import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status

from app.api.deps import ADMIN_ROLES, AdminDep, CurrentUserDep, DbDep, PaginationDep
from app.schemas.common import Page
from app.schemas.recording import (
    RecordedSession, RecordingContent, RecordingResponse, RecordingSettings, RecordingStatus, RecordingTicket,
    RecordingTicketRequest,
)
from app.services.recording_service import RecordingService

router = APIRouter()


def get_service(db: DbDep, user: CurrentUserDep) -> RecordingService:
    return RecordingService(db, user)


ServiceDep = Annotated[RecordingService, Depends(get_service)]


@router.get("/settings", response_model=RecordingSettings, summary="Whether screen recording is on and how long it is kept")
def recording_settings(user: CurrentUserDep, service: ServiceDep):
    return service.settings(for_admin=user.role in ADMIN_ROLES)


@router.get("/my-status", response_model=RecordingStatus, summary="Desktop app: may the screen be recorded now?")
def my_status(service: ServiceDep):
    return service.status()


@router.post("/tickets", response_model=RecordingTicket, summary="Desktop app: announce one recorded segment")
def create_ticket(data: RecordingTicketRequest, response: Response, service: ServiceDep):
    """Refused unless recording is on, the employee accepted a policy that covers it, and the segment lies inside their
    own work session and outside every break. Returns a key and an upload address for this one segment."""
    response.headers["Cache-Control"] = "no-store"
    return service.ticket(data)


@router.put("/{recording_id}/content", status_code=status.HTTP_204_NO_CONTENT,
            summary="Desktop app: send a segment to a development server that has no cloud storage")
def upload_content(recording_id: uuid.UUID, data: RecordingContent, service: ServiceDep) -> Response:
    service.receive_content(recording_id, data.content_base64)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{recording_id}/complete", status_code=status.HTTP_204_NO_CONTENT,
             summary="Desktop app: the segment is uploaded")
def complete(recording_id: uuid.UUID, service: ServiceDep) -> Response:
    service.complete(recording_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/sessions", response_model=Page[RecordedSession], summary="Recorded work sessions (ADMIN)")
def list_sessions(
    _: AdminDep, service: ServiceDep, pagination: PaginationDep,
    day: Annotated[date | None, Query(description="Day in the organization's time zone")] = None,
    employee_id: Annotated[uuid.UUID | None, Query()] = None,
):
    items, total = service.sessions(day, employee_id, pagination.offset, pagination.page_size)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/sessions/{work_session_id}", response_model=list[RecordingResponse],
            summary="The segments of one recorded work session, in order (ADMIN)")
def list_segments(work_session_id: uuid.UUID, _: AdminDep, service: ServiceDep):
    return service.segments(work_session_id)


@router.get("/{recording_id}/video", summary="Play one segment (ADMIN; every opening is logged)")
def recording_video(recording_id: uuid.UUID, _: AdminDep, service: ServiceDep) -> Response:
    return Response(content=service.video(recording_id), media_type="video/mp4")


@router.delete("/{recording_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete one segment (ADMIN)")
def delete_recording(recording_id: uuid.UUID, _: AdminDep, service: ServiceDep) -> Response:
    service.delete(recording_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
