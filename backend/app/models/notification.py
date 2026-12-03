import uuid
from enum import StrEnum

from sqlalchemy import Boolean, Enum, ForeignKey, Index, String, Text, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin


class NotificationEventType(StrEnum):
    TASK_ASSIGNED = "TASK_ASSIGNED"
    TASK_SUBMITTED = "TASK_SUBMITTED"
    TASK_REWORK = "TASK_REWORK"
    TASK_APPROVED = "TASK_APPROVED"
    CORRECTION_REQUESTED = "CORRECTION_REQUESTED"
    CORRECTION_DECIDED = "CORRECTION_DECIDED"
    COMMENT = "COMMENT"
    GENERAL = "GENERAL"


class Notification(CreatedAtMixin, Base):
    """An in-app notification for one user, scoped to their organization."""

    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_recipient", "organization_id", "recipient_user_id", "is_read", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    recipient_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    sender_name: Mapped[str] = mapped_column(String(150), default="")
    title: Mapped[str] = mapped_column(String(200))
    message: Mapped[str] = mapped_column(Text, default="")
    event_type: Mapped[NotificationEventType] = mapped_column(
        Enum(NotificationEventType, name="notification_event_type"),
        default=NotificationEventType.GENERAL,
        server_default=text("'GENERAL'"),
    )
    action_url: Mapped[str] = mapped_column(String(255), default="")
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
