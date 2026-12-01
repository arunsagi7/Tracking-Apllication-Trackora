import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    Boolean,
    DateTime,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class PauseType(StrEnum):
    BREAK = "BREAK"
    ANOTHER_REASON = "ANOTHER_REASON"


class TimerSession(Base):
    """One run of a task's timer by the assignee. Closed (end_time set) sessions sum to time taken."""

    __tablename__ = "timer_sessions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_timer_sessions_employee_org",
        ),
        Index("ix_timer_sessions_task", "task_id"),
        Index("ix_timer_sessions_active", "organization_id", "employee_id", "end_time"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    start_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    end_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    duration_seconds: Mapped[int | None] = mapped_column(Integer)
    is_rework_session: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))


class TaskPauseLog(Base):
    """A pause/break taken on a task between two timer sessions."""

    __tablename__ = "task_pause_logs"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_task_pause_logs_employee_org",
        ),
        Index("ix_task_pause_logs_task", "task_id", "end_time"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    pause_type: Mapped[PauseType] = mapped_column(
        Enum(PauseType, name="task_pause_type"), default=PauseType.BREAK, server_default=text("'BREAK'")
    )
    break_option: Mapped[str] = mapped_column(String(50), default="")
    break_duration_minutes: Mapped[int | None] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(Text, default="")
    start_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    end_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    duration_seconds: Mapped[int | None] = mapped_column(Integer)
