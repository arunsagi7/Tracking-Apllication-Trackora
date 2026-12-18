import uuid
from datetime import datetime
from typing import Annotated

from pydantic import Field

from app.models.enums import UserRole
from app.models.presence import PresenceStatus
from app.schemas.common import InputModel


class PresenceResponse(InputModel):
    user_id: uuid.UUID
    user_name: str
    user_email: str
    user_role: UserRole
    status: PresenceStatus
    current_desk: str
    x: int
    y: int
    is_camera_on: bool
    is_muted: bool
    desk_entered_at: datetime | None = None
    updated_at: datetime


class PresenceUpdate(InputModel):
    """Partial update of the caller's own presence; only sent fields change."""

    status: PresenceStatus | None = None
    x: int | None = None
    y: int | None = None
    desk: Annotated[str, Field(max_length=100)] | None = None
    is_camera_on: bool | None = None
    is_muted: bool | None = None


class VisitRequest(InputModel):
    """Tell colleagues that the caller is walking over to them in the virtual office."""

    user_ids: list[uuid.UUID] = Field(min_length=1, max_length=10)


class VisitResult(InputModel):
    notified: int
