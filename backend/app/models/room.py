import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import DateTime, Enum, ForeignKey, Integer, String, Text, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin


class RoomType(StrEnum):
    PERMANENT = "PERMANENT"
    TEMPORARY = "TEMPORARY"


class Room(TimestampMixin, Base):
    """A virtual-office room (Cosmos port). The "space" is the organization itself, so every
    room is scoped to one organization (tenant isolation). Real-time media is served by LiveKit;
    a room's LiveKit room name is its id. Permanent rooms are created by admins/managers;
    anyone may spin up a temporary room."""

    __tablename__ = "rooms"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    type: Mapped[RoomType] = mapped_column(
        Enum(RoomType, name="room_type"), default=RoomType.TEMPORARY, server_default=text("'TEMPORARY'")
    )
    capacity: Mapped[int] = mapped_column(Integer, default=20, server_default=text("20"))
    description: Mapped[str] = mapped_column(Text, default="", server_default="")
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
