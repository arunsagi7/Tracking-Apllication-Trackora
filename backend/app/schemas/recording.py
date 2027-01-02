import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AwareDatetime, Field

from app.schemas.common import InputModel, ORMModel

MAX_RECORDING_BYTES = 100 * 1024 * 1024


class RecordingSettings(ORMModel):
    enabled: bool
    retention_days: int
    stored_bytes: int | None = None  # administrators only
    max_storage_gb: int = 0


class RecordingStatus(ORMModel):
    """The server's answer to the desktop app: may the screen be recorded now, and how?"""

    allowed: bool
    reason: str
    work_session_id: uuid.UUID | None
    segment_seconds: int
    fps: int
    bitrate_kbps: int
    max_width: int
    server_time: datetime


class RecordingTicketRequest(InputModel):
    client_id: uuid.UUID
    work_session_id: uuid.UUID
    started_at: AwareDatetime
    ended_at: AwareDatetime
    size_bytes: Annotated[int, Field(ge=29, le=MAX_RECORDING_BYTES)]  # encrypted size (nonce + video + tag)


class RecordingTicket(ORMModel):
    id: uuid.UUID
    object_key: str
    key_base64: str              # opens this one recording only
    upload_url: str | None       # None = development server without cloud storage: PUT /recordings/{id}/content
    already_uploaded: bool


class RecordingContent(InputModel):
    content_base64: Annotated[str, Field(min_length=1, max_length=MAX_RECORDING_BYTES * 4 // 3 + 8)]


class RecordingResponse(ORMModel):
    id: uuid.UUID
    started_at: datetime
    ended_at: datetime
    duration_seconds: int
    size_bytes: int


class RecordedSession(ORMModel):
    """One work session that has recordings."""

    work_session_id: uuid.UUID
    employee_id: uuid.UUID
    employee_name: str
    employee_code: str
    first_started_at: datetime
    last_ended_at: datetime
    recorded_seconds: int
    segments: int
    size_bytes: int
