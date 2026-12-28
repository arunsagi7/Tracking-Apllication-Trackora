import uuid
from datetime import date, datetime, time
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import (
    Date,
    DateTime,
    Boolean,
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
    JSON,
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
    # How a recurring occurrence can end besides COMPLETED (HRMS). Set by the system or a review, never by hand.
    MISSED = "MISSED"  # the day passed and nobody touched it
    EXPIRED = "EXPIRED"  # the day passed with work started but not submitted
    REJECTED = "REJECTED"  # the reviewer closed the submission without rework


RECURRING_OUTCOMES = (TaskStatus.MISSED, TaskStatus.EXPIRED, TaskStatus.REJECTED)


class TaskQuality(StrEnum):
    # The five HRMS review levels.
    EXCELLENT = "EXCELLENT"
    GOOD = "GOOD"
    SATISFACTORY = "SATISFACTORY"
    BELOW_EXPECTATIONS = "BELOW_EXPECTATIONS"
    UNSATISFACTORY = "UNSATISFACTORY"
    # Earlier Trakora values, kept so reviews already recorded with them still load.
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
        # Occurrences of one recurring schedule share its RTASK-n, so only other tasks need a code of their own.
        Index("uq_tasks_org_code", "organization_id", "task_code", unique=True,
              postgresql_where=text("recurring_source_id IS NULL")),
        Index("ix_tasks_org_status", "organization_id", "status"),
        Index("ix_tasks_org_assignee", "organization_id", "assigned_to_employee_id"),
        Index("ix_tasks_org_department", "organization_id", "department_id"),
        Index("ix_tasks_department_request_status", "organization_id", "department_request_status"),
        Index("ix_tasks_recurring_source_date", "recurring_source_id", "generated_for_date"),
        Index("ix_tasks_inter_team_workflow", "inter_team_workflow_id", "inter_team_sequence"),
        Index(
            "uq_tasks_recurring_source_day", "recurring_source_id", "generated_for_date", unique=True,
            postgresql_where=text("recurring_source_id IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))

    # HRMS-compatible department/request metadata. ``department`` preserves the
    # department label recorded when the task was created; department_id remains
    # the tenant-safe FK used by Trackora authorization and reporting.
    department: Mapped[str] = mapped_column(String(100), default="", server_default=text("''"))

    # Human-facing identifiers, generated per organization at creation.
    task_code: Mapped[str] = mapped_column(String(30))
    sub_task_code: Mapped[str | None] = mapped_column(String(40))

    # Snapshot of the assignee's department at assignment (for the sub-code prefix and history).
    department_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)

    project_name: Mapped[str] = mapped_column(String(255), default="")
    task_name: Mapped[str] = mapped_column(String(255))
    task_details: Mapped[str] = mapped_column(Text, default="")

    assigned_to_employee_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    assigned_to_admin_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    assigned_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    reporter_user_id: Mapped[uuid.UUID | None] = mapped_column(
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

    department_request_status: Mapped[str] = mapped_column(
        String(20), default="not_requested", server_default=text("'not_requested'"), nullable=False
    )
    department_request_decided_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    department_request_recipient_employee_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("employees.id", ondelete="SET NULL")
    )
    department_request_decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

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
    task_creation_attachments: Mapped[list[dict]] = mapped_column(JSON, default=list, server_default=text("'[]'"))
    last_activity: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    recurring_source_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("recurring_task_definitions.id", ondelete="SET NULL"), nullable=True
    )
    generated_for_date: Mapped[date | None] = mapped_column(Date)

    # Inter-team workflow step linkage (ITASK-n). Steps remain ordinary tasks.
    inter_team_workflow_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("inter_team_workflows.id", ondelete="CASCADE"), nullable=True
    )
    inter_team_sequence: Mapped[int | None] = mapped_column(SmallInteger)
    inter_team_is_active: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))


class RecurringTaskDefinition(TimestampMixin, Base):
    """Organization-scoped recurrence rule; generated occurrences remain normal Task rows."""

    __tablename__ = "recurring_task_definitions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["assigned_to_employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_recurring_assignee_org",
        ),
        ForeignKeyConstraint(
            ["department_id", "organization_id"],
            ["departments.id", "departments.organization_id"],
            name="fk_recurring_department_org",
        ),
        Index("ix_recurring_org_active", "organization_id", "is_active"),
        UniqueConstraint("organization_id", "task_code", name="uq_recurring_org_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    task_code: Mapped[str] = mapped_column(String(30))  # RTASK-n, shared by every occurrence
    task_name: Mapped[str] = mapped_column(String(255))
    project_name: Mapped[str] = mapped_column(String(255), default="")
    task_details: Mapped[str] = mapped_column(Text, default="")
    assigned_to_employee_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    department_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    reporter_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    priority: Mapped[TaskPriority] = mapped_column(Enum(TaskPriority, name="task_priority"), default=TaskPriority.MEDIUM)
    allotted_time: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
    start_date: Mapped[date] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    weekdays: Mapped[list[int]] = mapped_column(JSON, default=list)
    excluded_dates: Mapped[list[str]] = mapped_column(JSON, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))
    # The last day occurrences were created for; the generator continues after it.
    generated_through: Mapped[date | None] = mapped_column(Date)
    # Set when the schedule is deleted while occurrences with logged time remain as history.
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
