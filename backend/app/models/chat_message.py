import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Text, Uuid
from sqlalchemy import text as sa_text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin


class ChatMessage(CreatedAtMixin, Base):
    """A chat message (Cosmos port). Either an in-room message (room_id set, is_direct False)
    or a 1:1 direct message (recipient_user_id set, is_direct True). Always org-scoped."""

    __tablename__ = "chat_messages"
    __table_args__ = (
        Index("ix_chat_messages_room", "organization_id", "room_id", "created_at"),
        Index("ix_chat_messages_direct", "organization_id", "sender_user_id", "recipient_user_id", "created_at"),
        Index("ix_chat_messages_direct_unread", "organization_id", "recipient_user_id", "sender_user_id", "is_direct", "read_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"), index=True)
    sender_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    room_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("rooms.id", ondelete="CASCADE"))
    recipient_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    text: Mapped[str] = mapped_column(Text)
    is_direct: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sa_text("false"))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
