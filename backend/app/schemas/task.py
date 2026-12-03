import uuid
from datetime import date, datetime, time
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.models.task import TaskPriority, TaskQuality, TaskStatus
from app.models.task_timer import PauseType
from app.models.task_activity import TaskActivityAction
from app.models.task_correction import CorrectionStatus
from app.schemas.common import InputModel, ORMModel


class TaskCreate(InputModel):
    task_name: Annotated[str, Field(min_length=1, max_length=255)]
    assigned_to_employee_id: uuid.UUID
    project_name: Annotated[str, Field(max_length=255)] = ""
    task_details: Annotated[str, Field(max_length=5000)] = ""
    priority: TaskPriority = TaskPriority.MEDIUM
    start_date: date | None = None
    due_date: date | None = None
    due_time: time | None = None
    allotted_time: Annotated[float, Field(ge=0, le=100000)] | None = None


class TaskUpdate(InputModel):
    """Edit / reassign. Every field optional; only those sent are changed."""

    task_name: Annotated[str, Field(min_length=1, max_length=255)] | None = None
    assigned_to_employee_id: uuid.UUID | None = None
    project_name: Annotated[str, Field(max_length=255)] | None = None
    task_details: Annotated[str, Field(max_length=5000)] | None = None
    priority: TaskPriority | None = None
    start_date: date | None = None
    due_date: date | None = None
    due_time: time | None = None
    allotted_time: Annotated[float, Field(ge=0, le=100000)] | None = None


class TaskSubmit(InputModel):
    task_sheet_link: Annotated[str, Field(max_length=5000)] = ""
    employee_remarks: Annotated[str, Field(max_length=5000)] = ""


class TaskApprove(InputModel):
    quality_of_task: TaskQuality
    rating: Annotated[int, Field(ge=1, le=5)] | None = None
    admin_remarks: Annotated[str, Field(max_length=2000)] = ""


class TaskRework(InputModel):
    admin_remarks: Annotated[str, Field(max_length=2000)] = ""


class TaskCancel(InputModel):
    cancel_reason: Annotated[str, Field(max_length=2000)] = ""


class TaskResponse(ORMModel):
    id: uuid.UUID
    task_code: str
    sub_task_code: str | None
    department_id: uuid.UUID | None
    department_name: str | None
    project_name: str
    task_name: str
    task_details: str
    assigned_to_employee_id: uuid.UUID
    assignee_name: str
    assignee_code: str
    assigned_by_user_id: uuid.UUID | None
    assigned_by_name: str | None
    priority: TaskPriority
    start_date: date | None
    assigned_date: date | None
    due_date: date | None
    due_time: time | None
    allotted_time: float | None
    status: TaskStatus
    status_before_hold: TaskStatus | None
    total_time_taken: float
    remaining_or_over_time: float
    task_sheet_link: str
    employee_remarks: str
    submitted_date: datetime | None
    quality_of_task: TaskQuality | None
    rating: int | None
    admin_remarks: str
    reviewed_date: datetime | None
    reviewed_by_user_id: uuid.UUID | None
    rework_count: int
    cancel_reason: str
    created_at: datetime
    updated_at: datetime


class TaskPauseInput(InputModel):
    pause_type: PauseType = PauseType.BREAK
    break_option: Annotated[str, Field(max_length=50)] = ""
    break_duration_minutes: Annotated[int, Field(ge=0, le=1440)] | None = None
    reason: Annotated[str, Field(max_length=500)] = ""


class TimerSessionResponse(ORMModel):
    id: uuid.UUID
    task_id: uuid.UUID
    employee_id: uuid.UUID
    start_time: datetime
    end_time: datetime | None
    duration_seconds: int | None
    is_rework_session: bool


class ActivePauseInfo(BaseModel):
    """The employee's currently open pause (break or paused task), if any."""

    task_id: uuid.UUID
    task_code: str | None = None
    task_name: str | None = None
    pause_type: PauseType = PauseType.BREAK
    break_option: str = ""
    break_duration_minutes: int | None = None
    reason: str = ""
    start_time: datetime


class ActiveSessionResponse(BaseModel):
    active: bool
    task_id: uuid.UUID | None = None
    task_code: str | None = None
    task_name: str | None = None
    session: TimerSessionResponse | None = None
    # Populated when the employee has no running timer but an open pause (task is on break / paused).
    active_pause: ActivePauseInfo | None = None


class TaskAttachmentCreate(InputModel):
    filename: Annotated[str, Field(min_length=1, max_length=255)]
    content_base64: Annotated[str, Field(min_length=1, max_length=14_000_000)]
    content_type: Annotated[str, Field(max_length=100)] = ""
    is_creation_attachment: bool = False


class TaskAttachmentResponse(ORMModel):
    id: uuid.UUID
    task_id: uuid.UUID
    filename: str
    content_type: str
    size_bytes: int
    uploaded_by_user_id: uuid.UUID | None
    uploaded_by_name: str | None
    is_creation_attachment: bool
    created_at: datetime


class TaskActivityResponse(ORMModel):
    id: uuid.UUID
    task_id: uuid.UUID
    actor_user_id: uuid.UUID | None
    actor_name: str | None
    action: TaskActivityAction
    from_status: TaskStatus | None
    to_status: TaskStatus | None
    note: str
    created_at: datetime


class CorrectionCreate(InputModel):
    session_id: uuid.UUID
    reason: Annotated[str, Field(min_length=1, max_length=2000)]
    requested_end_time: datetime


class CorrectionDecision(InputModel):
    decision: Literal["APPROVE", "REJECT"]
    admin_notes: Annotated[str, Field(max_length=2000)] = ""


class CorrectionResponse(ORMModel):
    id: uuid.UUID
    session_id: uuid.UUID
    task_id: uuid.UUID
    task_code: str
    requested_by_employee_id: uuid.UUID
    requested_by_name: str
    requested_by_code: str
    reason: str
    original_end_time: datetime | None
    requested_end_time: datetime
    status: CorrectionStatus
    admin_notes: str
    decided_by_user_id: uuid.UUID | None
    decided_at: datetime | None
    created_at: datetime


class TaskCommentCreate(InputModel):
    text: Annotated[str, Field(min_length=1, max_length=5000)]


class TaskCommentResponse(ORMModel):
    id: uuid.UUID
    actor_user_id: uuid.UUID | None
    actor_name: str | None
    text: str
    created_at: datetime


class ReportStatusCount(InputModel):
    status: TaskStatus
    count: int


class ReportQualityCount(InputModel):
    quality: TaskQuality
    count: int


class ReportEmployeeStat(InputModel):
    name: str
    code: str
    count: int
    hours: float


class ReportDepartmentStat(InputModel):
    name: str
    count: int
    hours: float


class CapacityMetrics(InputModel):
    """Current-month workload vs the organization's working-time capacity (derived from
    the org's attendance settings: working days + the expected daily window, in its time zone)."""

    monthly_assigned_hours: float
    monthly_working_hours: float
    monthly_working_days: int
    monthly_capacity_percentage: float
    month_name: str


class AdminReportSummary(CapacityMetrics):
    total_tasks: int
    completed: int
    completion_rate: float
    overdue: int
    total_hours: float
    avg_rating: float | None


class AdminReport(InputModel):
    summary: AdminReportSummary
    by_status: list[ReportStatusCount]
    by_employee: list[ReportEmployeeStat]
    by_department: list[ReportDepartmentStat]


class MyReportSummary(CapacityMetrics):
    total_tasks: int
    completed: int
    completion_rate: float
    total_hours: float
    avg_rating: float | None


class MyReport(InputModel):
    summary: MyReportSummary
    by_status: list[ReportStatusCount]
    by_quality: list[ReportQualityCount]


class TimelinePoint(InputModel):
    """One day of work vs break time for the dashboard's Work Timeline chart."""

    date: date
    work_seconds: int
    break_seconds: int


class AllocationPoint(InputModel):
    """One day of assigned hours vs the org's daily capacity for the Weekly Allocation chart."""

    date: date
    assigned_hours: float
    capacity_hours: float


# ---- Task Management · Projects/Boards overview (org-scoped department→project rollup) ----

class ProjectOverview(InputModel):
    """One project's task rollup inside a department. `project_name` is the raw value;
    an empty string is the catch-all bucket (shown as "General Tasks" on the client)."""

    project_name: str
    task_count: int
    not_started: int
    in_progress: int
    in_review: int
    completed: int
    on_hold: int
    cancelled: int
    total_hours: float
    allotted_hours: float


class DepartmentOverview(InputModel):
    """One department's task rollup. `department_id` is null for tasks with no department."""

    department_id: uuid.UUID | None
    department_name: str
    project_count: int
    task_count: int
    not_started: int
    in_progress: int
    in_review: int
    completed: int
    on_hold: int
    cancelled: int
    total_hours: float
    allotted_hours: float
    projects: list[ProjectOverview]


class TaskOverview(InputModel):
    """Projects/Boards landing payload for the Task Management area, scoped by role
    (ADMIN / SUPER_ADMIN: whole org; MANAGER: own department)."""

    department_count: int
    project_count: int
    task_count: int
    departments: list[DepartmentOverview]


# ---- Task Management · per-project Summary (server-computed, pagination-independent) ----

class ProjectStatusCount(InputModel):
    status: TaskStatus
    count: int


class ProjectPriorityCount(InputModel):
    priority: TaskPriority
    count: int


class ProjectQualityCount(InputModel):
    quality: TaskQuality
    count: int


class ProjectSummary(InputModel):
    """Accurate aggregates for one department+project, computed in SQL (not from a page),
    for the board's Summary tab. Buckets are disjoint and sum to total."""

    total: int
    backlog: int
    active: int
    in_review: int
    completed: int
    cancelled: int
    completion_percentage: float
    total_hours: float
    allotted_hours: float
    by_status: list[ProjectStatusCount]
    by_priority: list[ProjectPriorityCount]
    by_quality: list[ProjectQualityCount]
