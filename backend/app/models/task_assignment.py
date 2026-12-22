"""Per-person assignments of a shared task, and ordered inter-team workflows (ported from HRMS).

* ``TaskAssignment``: one row per employee on a multi-assignee normal task. Each person keeps their own
  allotted hours, status, timer total, submission and review; the parent task's status is derived from
  all of them (see ``derive_task_status``).
* ``InterTeamWorkflow``: the parent of an ordered chain of steps (``ITASK-n``). Every step is a normal
  ``Task`` row, so it reuses the timer, attachment and review flows. Submitting one step activates the next.
* ``AdopsFlow``: several inter-team workflows (projects) that run in parallel (``ADOPS-n``). One more
  single-step workflow holds the final task, which unlocks when every project is approved.
"""

import uuid
from datetime import datetime
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import (
    Boolean, DateTime, Enum, ForeignKey, ForeignKeyConstraint, Index, Integer, Numeric, SmallInteger,
    String, Text, UniqueConstraint, Uuid, text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin
from app.models.task import TaskQuality, TaskStatus


class TaskAssignment(TimestampMixin, Base):
    __tablename__ = "task_assignments"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_task_assignments_employee_org",
        ),
        UniqueConstraint("task_id", "employee_id", name="uq_task_assignments_task_employee"),
        Index("ix_task_assignments_org_employee", "organization_id", "employee_id"),
        Index("ix_task_assignments_task", "task_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    allotted_time: Mapped[Decimal] = mapped_column(Numeric(8, 2), default=Decimal("0"))
    status: Mapped[TaskStatus] = mapped_column(
        Enum(TaskStatus, name="task_status"),
        default=TaskStatus.NOT_STARTED,
        server_default=text("'NOT_STARTED'"),
    )
    total_time_taken: Mapped[Decimal] = mapped_column(Numeric(6, 2), default=Decimal("0"), server_default=text("0"))
    task_sheet_link: Mapped[str] = mapped_column(Text, default="", server_default=text("''"))
    employee_remarks: Mapped[str] = mapped_column(Text, default="", server_default=text("''"))
    submitted_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    quality_of_task: Mapped[TaskQuality | None] = mapped_column(Enum(TaskQuality, name="task_quality"))
    rating: Mapped[int | None] = mapped_column(SmallInteger)
    reviewer_remarks: Mapped[str] = mapped_column(Text, default="", server_default=text("''"))
    reviewed_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reviewed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    rework_count: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))


class InterTeamStatus(StrEnum):
    IN_PROGRESS = "in_progress"
    WAITING_APPROVAL = "waiting_approval"
    REWORK_NEEDED = "rework_needed"
    SUBMITTED = "submitted"
    COMPLETED = "completed"
    REJECTED = "rejected"


class AdopsFlowStatus(StrEnum):
    IN_PROGRESS = "in_progress"
    FINAL_READY = "final_ready"
    COMPLETED = "completed"


class AdopsFlow(TimestampMixin, Base):
    __tablename__ = "adops_flows"
    __table_args__ = (UniqueConstraint("organization_id", "flow_code", name="uq_adops_flows_org_code"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    flow_code: Mapped[str] = mapped_column(String(30))
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"))
    department: Mapped[str] = mapped_column(String(100), default="", server_default=text("''"))
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(
        String(20), default=AdopsFlowStatus.IN_PROGRESS.value, server_default=text("'in_progress'")
    )


class InterTeamCounter(Base):
    """The last ``IT-n`` step number issued in an organization. Numbers are never reused."""

    __tablename__ = "inter_team_counters"

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True
    )
    last_number: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))


class InterTeamWorkflow(TimestampMixin, Base):
    __tablename__ = "inter_team_workflows"
    __table_args__ = (
        UniqueConstraint("organization_id", "workflow_code", name="uq_inter_team_workflows_org_code"),
        Index("ix_inter_team_workflows_org_status", "organization_id", "status"),
        Index("ix_inter_team_workflows_adops_flow", "adops_flow_id", "adops_project_order"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    workflow_code: Mapped[str] = mapped_column(String(30))
    project_name: Mapped[str] = mapped_column(String(255))
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"))
    department: Mapped[str] = mapped_column(String(100), default="", server_default=text("''"))
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    total_steps: Mapped[int] = mapped_column(SmallInteger)
    current_step: Mapped[int] = mapped_column(SmallInteger, default=1, server_default=text("1"))
    status: Mapped[str] = mapped_column(
        String(20), default=InterTeamStatus.IN_PROGRESS.value, server_default=text("'in_progress'")
    )
    adops_flow_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("adops_flows.id", ondelete="CASCADE"))
    adops_project_order: Mapped[int | None] = mapped_column(SmallInteger)
    is_adops_final: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))


_READY = {TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED, TaskStatus.COMPLETED}


def derive_task_status(statuses: list[TaskStatus]) -> TaskStatus:
    """The shared task status from every assignee's status (HRMS ``sync_assignment_status``)."""
    if all(value == TaskStatus.COMPLETED for value in statuses):
        return TaskStatus.COMPLETED
    if TaskStatus.REWORK_NEEDED in statuses:
        return TaskStatus.REWORK_NEEDED
    if all(value in _READY for value in statuses):
        return TaskStatus.RESUBMITTED if TaskStatus.RESUBMITTED in statuses else TaskStatus.SUBMITTED
    if TaskStatus.IN_PROGRESS in statuses:
        return TaskStatus.IN_PROGRESS
    if TaskStatus.PAUSED in statuses:
        return TaskStatus.PAUSED
    return TaskStatus.NOT_STARTED
