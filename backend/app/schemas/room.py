import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import Field

from app.models.room import RoomType
from app.schemas.common import InputModel, ORMModel


class RoomAllowedMemberInfo(InputModel):
    user_id: uuid.UUID
    name: str
    email: str
    role: str
    department_name: str | None = None


class RoomCreate(InputModel):
    name: Annotated[str, Field(min_length=1, max_length=150)]
    type: RoomType = RoomType.TEMPORARY
    capacity: Annotated[int, Field(ge=1, le=1000)] = 20
    description: Annotated[str, Field(max_length=2000)] = ""
    scheduled_at: datetime | None = None
    is_restricted: bool | None = None
    allowed_user_ids: list[uuid.UUID] = []


class RoomUpdate(InputModel):
    """Partial update; only sent fields change."""

    name: Annotated[str, Field(min_length=1, max_length=150)] | None = None
    type: RoomType | None = None
    capacity: Annotated[int, Field(ge=1, le=1000)] | None = None
    description: Annotated[str, Field(max_length=2000)] | None = None
    scheduled_at: datetime | None = None
    is_restricted: bool | None = None
    allowed_user_ids: list[uuid.UUID] | None = None


class RoomResponse(ORMModel):
    id: uuid.UUID
    organization_id: uuid.UUID
    name: str
    type: RoomType
    capacity: int
    description: str
    created_by_user_id: uuid.UUID | None
    created_by_name: str | None = None
    scheduled_at: datetime | None
    is_restricted: bool = False
    allowed_members: list[RoomAllowedMemberInfo] = []
    can_join_directly: bool = True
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


class RoomLockToggleInput(InputModel):
    """Toggle lock state on a named Virtual Office room (e.g. Cabin 1, War Room)."""

    room_name: Annotated[str, Field(min_length=1, max_length=100)]
    is_locked: bool


class RoomLockState(InputModel):
    """Current lock state for a Virtual Office room."""

    room_name: str
    is_locked: bool
    locked_by_user_id: uuid.UUID | None = None
    locked_by_name: str | None = None
    locked_at: datetime | None = None


class RoomKnockCreateInput(InputModel):
    """Create a knock request for a locked Virtual Office room."""

    room_name: Annotated[str, Field(min_length=1, max_length=100)]


class RoomKnockRespondInput(InputModel):
    """Respond to an incoming knock request as the current room lock owner."""

    action: Literal["approve", "decline"]


class RoomKnockResponse(InputModel):
    """Serialized knock request state."""

    id: uuid.UUID
    room_name: str
    requester_user_id: uuid.UUID
    requester_name: str
    status: str
    responded_by_user_id: uuid.UUID | None = None
    responded_at: datetime | None = None
    created_at: datetime


class RoomLocksSnapshot(InputModel):
    """Snapshot returned to the Virtual Office map poller.

    incoming_knocks only contains requests for rooms locked by the caller.
    my_knocks contains recent knocks created by the caller.
    """

    locks: list[RoomLockState]
    incoming_knocks: list[RoomKnockResponse]
    my_knocks: list[RoomKnockResponse]


class GuestInviteCreateInput(InputModel):
    """Generate a fixed-room guest invite token (Admin / Manager / Team Lead)."""

    room_id: Annotated[str, Field(min_length=1, max_length=100)]


class GuestInviteCreateResponse(InputModel):
    token: str
    room_id: str
    room_name: str
    organization_name: str


class GuestInviteValidateResponse(InputModel):
    valid: bool
    organization_name: str
    room_id: str
    room_name: str


class GuestInviteJoinInput(InputModel):
    token: Annotated[str, Field(min_length=10, max_length=2000)]
    guest_name: Annotated[str, Field(min_length=1, max_length=120)]


class GuestInviteJoinResponse(InputModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    refresh_expires_in: int
    room_id: str
    room_name: str


class GuestAccessRequestInput(InputModel):
    room_id: Annotated[str, Field(min_length=1, max_length=100)]
    room_name: Annotated[str, Field(min_length=1, max_length=150)]


class GuestRoomAccessRequestResponse(InputModel):
    id: uuid.UUID
    guest_user_id: uuid.UUID
    guest_name: str
    requested_room: str
    requested_room_name: str
    status: str
    responded_by_user_id: uuid.UUID | None = None
    responded_at: datetime | None = None
    created_at: datetime


class GuestAccessStatusResponse(InputModel):
    role: str
    is_guest: bool
    access_mode: str
    allowed_rooms: list[str]
    latest_request: GuestRoomAccessRequestResponse | None = None


class GuestAccessRespondInput(InputModel):
    action: Literal["approve_room", "approve_all", "reject"]


class GuestAccessRespondResponse(InputModel):
    status: str
    action: str
    guest_name: str
    requested_room: str
    requested_room_name: str
    access_mode: str
    allowed_rooms: list[str]


class RoomJoinRespondInput(InputModel):
    action: Literal["approve", "decline"]


class RoomJoinRequestResponse(InputModel):
    id: uuid.UUID
    room_id: uuid.UUID
    room_name: str
    requester_user_id: uuid.UUID
    requester_name: str
    requester_email: str
    requester_department: str | None = None
    status: str
    responded_by_user_id: uuid.UUID | None = None
    responded_at: datetime | None = None
    created_at: datetime


class RoomJoinStatusResponse(InputModel):
    room_id: uuid.UUID
    room_name: str
    is_restricted: bool
    can_join: bool
    created_by_name: str | None = None
    request: RoomJoinRequestResponse | None = None
