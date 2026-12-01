import uuid
from datetime import date, datetime, time
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import (
    Date,
    DateTime,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Numeric,
    SmallInteger,
    String,
    Text,
    Time,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin


class TaskPriority(StrEnum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"


class TaskStatus(StrEnum):
    NOT_STARTED = "NOT_STARTED"
    IN_PROGRESS = "IN_PROGRESS"
    PAUSED = "PAUSED"
    SUBMITTED = "SUBMITTED"
    REWORK_NEEDED = "REWORK_NEEDED"
    RESUBMITTED = "RESUBMITTED"
    COMPLETED = "COMPLETED"
    ON_HOLD = "ON_HOLD"
    CANCELLED = "CANCELLED"


class TaskQuality(StrEnum):
    EXCELLENT = "EXCELLENT"
    GOOD = "GOOD"
    NEEDS_IMPROVEMENT = "NEEDS_IMPROVEMENT"
    REWORK_NEEDED = "REWORK_NEEDED"
    REJECTED = "REJECTED"


class Task(TimestampMixin, Base):
    """A unit of work assigned to an employee. Always scoped to one organization (tenant isolation).

    Ported from the HRMS Tasks app, adapted to Trackora's multi-tenant / role model. Admins and
    managers create and review; the assigned employee works and submits. Timers, attachments and
    recurring definitions are layered on in later increments.
    """

    __tablename__ = "tasks"
    __table_args__ = (
        # Keep the assignee in the same organization as the task (DB-enforced, same pattern as attendance).
        ForeignKeyConstraint(
            ["assigned_to_employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_tasks_assignee_org",
        ),
        UniqueConstraint("organization_id", "task_code", name="uq_tasks_org_code"),
        Index("ix_tasks_org_status", "organization_id", "status"),
        Index("ix_tasks_org_assignee", "organization_id", "assigned_to_employee_id"),
        Index("ix_tasks_org_department", "organization_id", "department_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))

    # Human-facing identifiers, generated per organization at creation.
    task_code: Mapped[str] = mapped_column(String(30))
    sub_task_code: Mapped[str | None] = mapped_column(String(40))

    # Snapshot of the assignee's department at assignment (for the sub-code prefix and history).
    department_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)

    project_name: Mapped[str] = mapped_column(String(255), default="")
    task_name: Mapped[str] = mapped_column(String(255))
    task_details: Mapped[str] = mapped_column(Text, default="")

    assigned_to_employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    assigned_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )

    priority: Mapped[TaskPriority] = mapped_column(
        Enum(TaskPriority, name="task_priority"), default=TaskPriority.MEDIUM
    )
    start_date: Mapped[date | None] = mapped_column(Date)
    assigned_date: Mapped[date | None] = mapped_column(Date)
    due_date: Mapped[date | None] = mapped_column(Date)
    due_time: Mapped[time | None] = mapped_column(Time)
    allotted_time: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))

    status: Mapped[TaskStatus] = mapped_column(
        Enum(TaskStatus, name="task_status"),
        default=TaskStatus.NOT_STARTED,
        server_default=text("'NOT_STARTED'"),
    )
    status_before_hold: Mapped[TaskStatus | None] = mapped_column(Enum(TaskStatus, name="task_status"))

    # Timer totals (filled by the timer increment; columns present now so the schema is stable).
    total_time_taken: Mapped[Decimal] = mapped_column(Numeric(6, 2), default=Decimal("0"), server_default=text("0"))
    remaining_or_over_time: Mapped[Decimal] = mapped_column(Numeric(6, 2), default=Decimal("0"), server_default=text("0"))

    # Submission (filled by the employee).
    task_sheet_link: Mapped[str] = mapped_column(Text, default="")
    employee_remarks: Mapped[str] = mapped_column(Text, default="")
    submitted_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    # Review (filled by the admin / manager).
    quality_of_task: Mapped[TaskQuality | None] = mapped_column(Enum(TaskQuality, name="task_quality"))
    rating: Mapped[int | None] = mapped_column(SmallInteger)
    admin_remarks: Mapped[str] = mapped_column(Text, default="")
    reviewed_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reviewed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    rework_count: Mapped[int] = mapped_column(default=0, server_default=text("0"))
    cancel_reason: Mapped[str] = mapped_column(Text, default="")
