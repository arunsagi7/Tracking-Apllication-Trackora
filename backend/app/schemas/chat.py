import uuid
from datetime import datetime
from typing import Annotated

from pydantic import Field

from app.models.enums import UserRole
from app.schemas.common import InputModel


class MessageCreate(InputModel):
    text: Annotated[str, Field(min_length=1, max_length=5_000_000)]


class MessageResponse(InputModel):
    id: uuid.UUID
    room_id: uuid.UUID | None
    sender_user_id: uuid.UUID
    sender_name: str
    recipient_user_id: uuid.UUID | None
    text: str
    is_direct: bool
    created_at: datetime
    read_at: datetime | None = None


class ContactResponse(InputModel):
    user_id: uuid.UUID
    name: str
    email: str
    role: UserRole
    department_name: str | None = None
    unread_count: int = 0
    last_message_at: datetime | None = None
