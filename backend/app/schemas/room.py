import uuid
from datetime import datetime
from typing import Annotated

from pydantic import Field

from app.models.room import RoomType
from app.schemas.common import InputModel, ORMModel


class RoomCreate(InputModel):
    name: Annotated[str, Field(min_length=1, max_length=150)]
    type: RoomType = RoomType.TEMPORARY
    capacity: Annotated[int, Field(ge=1, le=1000)] = 20
    description: Annotated[str, Field(max_length=2000)] = ""
    scheduled_at: datetime | None = None


class RoomUpdate(InputModel):
    """Partial update; only sent fields change."""

    name: Annotated[str, Field(min_length=1, max_length=150)] | None = None
    type: RoomType | None = None
    capacity: Annotated[int, Field(ge=1, le=1000)] | None = None
    description: Annotated[str, Field(max_length=2000)] | None = None
    scheduled_at: datetime | None = None


class RoomResponse(ORMModel):
    id: uuid.UUID
    organization_id: uuid.UUID
    name: str
    type: RoomType
    capacity: int
    description: str
    created_by_user_id: uuid.UUID | None
    scheduled_at: datetime | None
    created_at: datetime
    updated_at: datetime


class RoomTokenResponse(InputModel):
    """A short-lived LiveKit join token for one room."""

    token: str
    server_url: str
    room_name: str
    participant_identity: str


class ModerateInput(InputModel):
    """Body for a moderation action. track_sid is required for 'mute'."""

    track_sid: str | None = None
