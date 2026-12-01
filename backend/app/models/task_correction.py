import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import DateTime, Enum, ForeignKey, ForeignKeyConstraint, Index, Text, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin


class CorrectionStatus(StrEnum):
    PENDING = "PENDING"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"


class TaskCorrectionRequest(CreatedAtMixin, Base):
    """An employee's request to fix a closed timer session's end time (and thus its duration)."""

    __tablename__ = "task_corrections"
    __table_args__ = (
        ForeignKeyConstraint(
            ["requested_by_employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_task_corrections_employee_org",
        ),
        Index("ix_task_corrections_org_status", "organization_id", "status"),
        Index("ix_task_corrections_task", "task_id"),
        Index("ix_task_corrections_session", "session_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("timer_sessions.id", ondelete="CASCADE"))
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    requested_by_employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    reason: Mapped[str] = mapped_column(Text, default="")
    original_end_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    requested_end_time: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[CorrectionStatus] = mapped_column(
        Enum(CorrectionStatus, name="correction_status"),
        default=CorrectionStatus.PENDING,
        server_default=text("'PENDING'"),
    )
    admin_notes: Mapped[str] = mapped_column(Text, default="")
    decided_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
