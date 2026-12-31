import base64
import binascii
import uuid
from typing import Annotated
from pathlib import PurePosixPath
from urllib.parse import quote

from fastapi import APIRouter, Query, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import or_, select

from app.api.deps import AdminDep, DbDep
from app.core.exceptions import BusinessRuleError, NotFoundError
from app.integrations import storage
from app.models.talent_profile import TalentProfile, TalentProfileAttachment
from app.schemas.talent_profile import (
    TalentProfileAttachmentResponse,
    TalentProfileAttachmentUpload,
    TalentProfileResponse,
    TalentProfileWrite,
)

router = APIRouter()
MAX_RESUME_SIZE = 10 * 1024 * 1024
RESUME_TYPES = {
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


@router.get("/", response_model=list[TalentProfileResponse])
def list_profiles(user: AdminDep, db: DbDep, search: Annotated[str | None, Query(max_length=120)] = None):
    query = select(TalentProfile).where(TalentProfile.organization_id == user.organization_id)
    if search:
        # Candidate data is JSON and varies by form version; search the common identity fields.
        query = query.where(or_(TalentProfile.data["values"]["name"].as_string().ilike(f"%{search}%"), TalentProfile.data["values"]["email"].as_string().ilike(f"%{search}%")))
    return list(db.scalars(query.order_by(TalentProfile.updated_at.desc()).limit(200)))


@router.post("/", response_model=TalentProfileResponse, status_code=status.HTTP_201_CREATED)
def create_profile(data: TalentProfileWrite, user: AdminDep, db: DbDep):
    row = TalentProfile(organization_id=user.organization_id, created_by_user_id=user.id, data=data.data, completed_level=data.completed_level, status=data.status)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _get(profile_id: uuid.UUID, user: AdminDep, db: DbDep) -> TalentProfile:
    row = db.scalar(select(TalentProfile).where(TalentProfile.id == profile_id, TalentProfile.organization_id == user.organization_id))
    if row is None:
        raise NotFoundError("Talent profile not found")
    return row


@router.get("/{profile_id}", response_model=TalentProfileResponse)
def get_profile(profile_id: uuid.UUID, user: AdminDep, db: DbDep):
    return _get(profile_id, user, db)


@router.put("/{profile_id}", response_model=TalentProfileResponse)
def update_profile(profile_id: uuid.UUID, data: TalentProfileWrite, user: AdminDep, db: DbDep):
    row = _get(profile_id, user, db)
    row.data = data.data
    row.completed_level = data.completed_level
    row.status = data.status
    db.commit()
    db.refresh(row)
    return row


@router.delete("/{profile_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_profile(profile_id: uuid.UUID, user: AdminDep, db: DbDep):
    row = _get(profile_id, user, db)
    attachments = db.scalars(select(TalentProfileAttachment).where(
        TalentProfileAttachment.talent_profile_id == row.id,
        TalentProfileAttachment.organization_id == user.organization_id,
    ))
    for attachment in attachments:
        storage.delete(attachment.object_key)
    db.delete(row)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{profile_id}/attachments", response_model=list[TalentProfileAttachmentResponse])
def list_attachments(profile_id: uuid.UUID, user: AdminDep, db: DbDep):
    profile = _get(profile_id, user, db)
    return list(db.scalars(select(TalentProfileAttachment).where(
        TalentProfileAttachment.talent_profile_id == profile.id,
        TalentProfileAttachment.organization_id == user.organization_id,
    ).order_by(TalentProfileAttachment.created_at.desc())))


@router.post("/{profile_id}/attachments/resume", response_model=TalentProfileAttachmentResponse,
             status_code=status.HTTP_201_CREATED)
def upload_resume(
    profile_id: uuid.UUID,
    data: TalentProfileAttachmentUpload,
    user: AdminDep,
    db: DbDep,
):
    profile = _get(profile_id, user, db)
    filename = data.filename.replace("\\", "/").rsplit("/", 1)[-1].strip()
    suffix = PurePosixPath(filename).suffix.lower()
    content_type = RESUME_TYPES.get(suffix)
    if not filename or not content_type:
        raise BusinessRuleError("Resume must be a PDF, DOC, or DOCX file")
    try:
        content = base64.b64decode(data.content_base64, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise BusinessRuleError("The uploaded resume could not be read") from exc
    if not content:
        raise BusinessRuleError("The uploaded resume is empty")
    if len(content) > MAX_RESUME_SIZE:
        raise BusinessRuleError("Resume files must be 10 MB or smaller")

    key = f"talent-profiles/{user.organization_id}/{profile.id}/{uuid.uuid4().hex}{suffix}"
    storage.put(key, content)
    previous = db.scalar(select(TalentProfileAttachment).where(
        TalentProfileAttachment.talent_profile_id == profile.id,
        TalentProfileAttachment.organization_id == user.organization_id,
        TalentProfileAttachment.kind == "RESUME",
    ))
    attachment = TalentProfileAttachment(
        talent_profile_id=profile.id,
        organization_id=user.organization_id,
        uploaded_by_user_id=user.id,
        kind="RESUME",
        filename=filename,
        content_type=content_type,
        size_bytes=len(content),
        object_key=key,
    )
    db.add(attachment)
    try:
        db.commit()
        db.refresh(attachment)
    except Exception:
        db.rollback()
        storage.delete(key)
        raise
    if previous is not None:
        storage.delete(previous.object_key)
        db.delete(previous)
        db.commit()
    return attachment


@router.get("/{profile_id}/attachments/{attachment_id}/download")
def download_attachment(profile_id: uuid.UUID, attachment_id: uuid.UUID, user: AdminDep, db: DbDep):
    profile = _get(profile_id, user, db)
    attachment = db.scalar(select(TalentProfileAttachment).where(
        TalentProfileAttachment.id == attachment_id,
        TalentProfileAttachment.talent_profile_id == profile.id,
        TalentProfileAttachment.organization_id == user.organization_id,
    ))
    if attachment is None:
        raise NotFoundError("Talent profile attachment not found")
    content = storage.get(attachment.object_key)
    filename = quote(attachment.filename)
    return StreamingResponse(
        iter([content]),
        media_type=attachment.content_type,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{filename}", "X-Content-Type-Options": "nosniff"},
    )


@router.delete("/{profile_id}/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_attachment(profile_id: uuid.UUID, attachment_id: uuid.UUID, user: AdminDep, db: DbDep):
    profile = _get(profile_id, user, db)
    attachment = db.scalar(select(TalentProfileAttachment).where(
        TalentProfileAttachment.id == attachment_id,
        TalentProfileAttachment.talent_profile_id == profile.id,
        TalentProfileAttachment.organization_id == user.organization_id,
    ))
    if attachment is None:
        raise NotFoundError("Talent profile attachment not found")
    storage.delete(attachment.object_key)
    db.delete(attachment)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
