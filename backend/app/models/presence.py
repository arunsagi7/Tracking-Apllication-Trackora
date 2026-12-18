import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Boolean, DateTime, Enum, ForeignKey, Integer, String, UniqueConstraint, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class PresenceStatus(StrEnum):
    ONLINE = "ONLINE"
    BUSY = "BUSY"
    IN_ROOM = "IN_ROOM"
    OFFLINE = "OFFLINE"


class Presence(Base):
    """A user's live presence in the virtual office (Cosmos port). One row per user per
    organization (the "space" is the organization). Holds status plus the avatar's position
    on the office map and camera/mic state. The office view polls these rows."""

    __tablename__ = "presence"
    __table_args__ = (UniqueConstraint("organization_id", "user_id", name="uq_presence_org_user"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    status: Mapped[PresenceStatus] = mapped_column(
        Enum(PresenceStatus, name="presence_status"), default=PresenceStatus.ONLINE, server_default=text("'ONLINE'")
    )
    current_desk: Mapped[str] = mapped_column(String(100), default="Reception Area", server_default="Reception Area")
    x: Mapped[int] = mapped_column(Integer, default=270, server_default=text("270"))
    y: Mapped[int] = mapped_column(Integer, default=725, server_default=text("725"))
    is_camera_on: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    is_muted: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    desk_entered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    office_heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
