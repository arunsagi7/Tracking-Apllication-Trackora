import base64
import binascii
import hashlib
import hmac
import secrets
import uuid
from typing import Annotated
from pathlib import PurePosixPath
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, Query, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import or_, select

from app.api.deps import AdminDep, DbDep
from app.api.ratelimit import rate_limit_public_talent_application
from app.core.exceptions import BusinessRuleError, NotFoundError
from app.integrations import storage
from app.models.organization import Organization
from app.models.talent_profile import TalentProfile, TalentProfileAttachment
from app.schemas.talent_profile import (
    TalentProfileAttachmentResponse,
    TalentProfileAttachmentUpload,
    TalentProfileResponse,
    TalentProfileWrite,
    PublicApplicationCreate,
    PublicApplicationCreated,
    PublicApplicationUpdate,
    PublicOrganizationResponse,
)

router = APIRouter()
MAX_RESUME_SIZE = 10 * 1024 * 1024
RESUME_TYPES = {
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}
PublicApplyRateDep = Annotated[None, Depends(rate_limit_public_talent_application)]


def _find_public_profile(profile_id: uuid.UUID, token: str | None, db: DbDep) -> TalentProfile:
    if not token:
        raise NotFoundError("Application not found")
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    row = db.scalar(select(TalentProfile).where(TalentProfile.id == profile_id))
    if row is None or row.public_token_hash is None or not hmac.compare_digest(row.public_token_hash, token_hash):
        raise NotFoundError("Application not found")
    return row


def _valid_public_application(data: dict) -> bool:
    values = data.get("values") if isinstance(data, dict) else None
    if not isinstance(values, dict):
        return False
    name = values.get("name")
    email = values.get("email")
    return (
        isinstance(name, str) and bool(name.strip()) and len(name) <= 200
        and isinstance(email, str) and "@" in email and len(email) <= 320
        and values.get("consent") == "true"
    )


def _public_candidate_data(data: dict, previous: dict | None = None) -> dict:
    """Keep anonymous applicants from setting internal recruiter workflow fields."""
    cleaned = {key: value for key, value in data.items() if key != "recruitment"}
    recruitment = (previous or {}).get("recruitment")
    if recruitment is not None:
        cleaned["recruitment"] = recruitment
    return cleaned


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


@router.get("/public/talent-applications/{organization_slug}", response_model=PublicOrganizationResponse)
def public_application_organization(organization_slug: str, db: DbDep):
    organization = db.scalar(select(Organization).where(
        Organization.slug == organization_slug,
        Organization.is_active.is_(True),
    ))
    if organization is None:
        raise NotFoundError("This application link is not available")
    return PublicOrganizationResponse(name=organization.name, slug=organization.slug)


@router.post("/public/talent-applications/{organization_slug}", response_model=PublicApplicationCreated,
             status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limit_public_talent_application)])
def create_public_application(organization_slug: str, data: PublicApplicationCreate, db: DbDep):
    organization = db.scalar(select(Organization).where(
        Organization.slug == organization_slug,
        Organization.is_active.is_(True),
    ))
    if organization is None:
        raise NotFoundError("This application link is not available")
    if not _valid_public_application(data.data):
        raise BusinessRuleError("Enter your name and a valid email, and accept the recruitment information consent.")
    token = secrets.token_urlsafe(32)
    profile = TalentProfile(
        organization_id=organization.id,
        created_by_user_id=None,
        status="SUBMITTED",
        completed_level=data.completed_level,
        data=_public_candidate_data(data.data),
        public_token_hash=hashlib.sha256(token.encode("utf-8")).hexdigest(),
    )
    db.add(profile)
    db.commit()
    db.refresh(profile)
    return PublicApplicationCreated(profile=profile, application_token=token)


@router.put("/public/talent-applications/{profile_id}", response_model=TalentProfileResponse,
            dependencies=[Depends(rate_limit_public_talent_application)])
def update_public_application(
    profile_id: uuid.UUID,
    data: PublicApplicationUpdate,
    db: DbDep,
    application_token: Annotated[str | None, Header(alias="X-Application-Token")] = None,
):
    profile = _find_public_profile(profile_id, application_token, db)
    if not _valid_public_application(data.data):
        raise BusinessRuleError("Enter your name and a valid email, and accept the recruitment information consent.")
    profile.data = _public_candidate_data(data.data, profile.data)
    profile.completed_level = max(profile.completed_level, data.completed_level)
    db.commit()
    db.refresh(profile)
    return profile


@router.get("/public/talent-applications/{profile_id}", response_model=TalentProfileResponse)
def get_public_application(
    profile_id: uuid.UUID,
    db: DbDep,
    application_token: Annotated[str | None, Header(alias="X-Application-Token")] = None,
):
    return _find_public_profile(profile_id, application_token, db)


@router.get("/public/talent-applications/{profile_id}/attachments", response_model=list[TalentProfileAttachmentResponse])
def list_public_attachments(
    profile_id: uuid.UUID,
    db: DbDep,
    application_token: Annotated[str | None, Header(alias="X-Application-Token")] = None,
):
    profile = _find_public_profile(profile_id, application_token, db)
    return list(db.scalars(select(TalentProfileAttachment).where(
        TalentProfileAttachment.talent_profile_id == profile.id,
        TalentProfileAttachment.organization_id == profile.organization_id,
    ).order_by(TalentProfileAttachment.created_at.desc())))


@router.post("/public/talent-applications/{profile_id}/resume", response_model=TalentProfileAttachmentResponse,
             status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limit_public_talent_application)])
def upload_public_resume(
    profile_id: uuid.UUID,
    data: TalentProfileAttachmentUpload,
    db: DbDep,
    application_token: Annotated[str | None, Header(alias="X-Application-Token")] = None,
):
    profile = _find_public_profile(profile_id, application_token, db)
    filename = data.filename.replace("\\", "/").rsplit("/", 1)[-1].strip()
    suffix = PurePosixPath(filename).suffix.lower()
    content_type = RESUME_TYPES.get(suffix)
    if not filename or not content_type:
        raise BusinessRuleError("Resume must be a PDF, DOC, or DOCX file")
    try:
        content = base64.b64decode(data.content_base64, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise BusinessRuleError("The uploaded resume could not be read") from exc
    if not content or len(content) > MAX_RESUME_SIZE:
        raise BusinessRuleError("Resume must contain data and be 10 MB or smaller")
    key = f"talent-profiles/{profile.organization_id}/{profile.id}/{uuid.uuid4().hex}{suffix}"
    storage.put(key, content)
    attachment = TalentProfileAttachment(
        talent_profile_id=profile.id,
        organization_id=profile.organization_id,
        uploaded_by_user_id=None,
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
    return attachment
