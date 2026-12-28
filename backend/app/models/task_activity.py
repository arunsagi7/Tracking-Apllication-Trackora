import uuid
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, Index, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin
from app.models.task import TaskStatus


class TaskActivityAction(StrEnum):
    CREATED = "CREATED"
    ASSIGNED = "ASSIGNED"
    EDITED = "EDITED"
    STARTED = "STARTED"
    PAUSED = "PAUSED"
    RESUMED = "RESUMED"
    SUBMITTED = "SUBMITTED"
    APPROVED = "APPROVED"
    REWORK_REQUESTED = "REWORK_REQUESTED"
    REJECTED = "REJECTED"
    HOLD = "HOLD"
    RELEASED_HOLD = "RELEASED_HOLD"
    CANCELLED = "CANCELLED"
    ATTACHMENT_ADDED = "ATTACHMENT_ADDED"
    ATTACHMENT_REMOVED = "ATTACHMENT_REMOVED"
    CORRECTION_REQUESTED = "CORRECTION_REQUESTED"
    CORRECTION_DECIDED = "CORRECTION_DECIDED"
    COMMENT = "COMMENT"
    REQUEST_SENT = "REQUEST_SENT"
    REQUEST_RESPONDED = "REQUEST_RESPONDED"
    REQUEST_REWORK_REQUESTED = "REQUEST_REWORK_REQUESTED"
    REQUEST_ACCEPTED = "REQUEST_ACCEPTED"
    REQUEST_CLOSED = "REQUEST_CLOSED"
    DEPARTMENT_REQUEST_APPROVED = "DEPARTMENT_REQUEST_APPROVED"
    DEPARTMENT_REQUEST_REJECTED = "DEPARTMENT_REQUEST_REJECTED"
    DEPARTMENT_REQUEST_SENT = "DEPARTMENT_REQUEST_SENT"


class TaskActivityLog(CreatedAtMixin, Base):
    """An immutable audit entry: one row per action taken on a task (who, what, when)."""

    __tablename__ = "task_activity_logs"
    __table_args__ = (Index("ix_task_activity_logs_task", "task_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    action: Mapped[TaskActivityAction] = mapped_column(Enum(TaskActivityAction, name="task_activity_action"))
    from_status: Mapped[TaskStatus | None] = mapped_column(Enum(TaskStatus, name="task_status"))
    to_status: Mapped[TaskStatus | None] = mapped_column(Enum(TaskStatus, name="task_status"))
    note: Mapped[str] = mapped_column(Text, default="")
