import uuid
from datetime import date, datetime, time
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from app.models.task import TaskPriority, TaskQuality, TaskStatus
from app.models.task_timer import PauseType
from app.models.task_activity import TaskActivityAction
from app.models.task_correction import CorrectionStatus
from app.models.task_collaboration import TaskProjectMode, TaskRequestAttachmentKind, TaskRequestStatus
from app.models.enums import UserRole
from app.schemas.common import InputModel, ORMModel


WorkspaceScope = Literal["mine", "team", "department", "department_mine", "department_requests"]


class TaskAssigneeInput(InputModel):
    """One person on a multi-assignee task, with their own allotted hours."""

    employee_id: uuid.UUID
    allotted_time: Annotated[float, Field(ge=0, le=999999.99)]


class TaskCreate(InputModel):
    task_name: Annotated[str, Field(min_length=1, max_length=255)]
    # Two or more people, each with their own hours (HRMS multi-assignee task). Normal tasks only.
    assignees: list[TaskAssigneeInput] | None = None
    # Which workspace the task is created from (HRMS rules differ for a team lead's team vs department board).
    workspace_scope: WorkspaceScope | None = None
    assigned_to_employee_id: uuid.UUID | None = None
    department_id: uuid.UUID | None = None
    reporter_user_id: uuid.UUID | None = None
    project_name: Annotated[str, Field(max_length=255)] = ""
    task_details: Annotated[str, Field(max_length=5000)] = ""
    priority: TaskPriority = TaskPriority.MEDIUM
    start_date: date | None = None
    due_date: date | None = None
    due_time: time | None = None
    allotted_time: Annotated[float, Field(ge=0, le=100000)] | None = None
    status: TaskStatus | None = None


class RecurringTaskCreate(TaskCreate):
    assigned_to_employee_id: uuid.UUID | None = None
    start_date: date
    end_date: date | None = None
    weekdays: list[Annotated[int, Field(ge=0, le=6)]] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5])


class RecurringTaskUpdate(InputModel):
    task_name: Annotated[str, Field(min_length=1, max_length=255)] | None = None
    project_name: Annotated[str, Field(max_length=255)] | None = None
    task_details: Annotated[str, Field(max_length=5000)] | None = None
    assigned_to_employee_id: uuid.UUID | None = None
    reporter_user_id: uuid.UUID | None = None
    priority: TaskPriority | None = None
    allotted_time: Annotated[float, Field(ge=0, le=100000)] | None = None
    start_date: date | None = None
    end_date: date | None = None
    weekdays: list[Annotated[int, Field(ge=0, le=6)]] | None = None
    excluded_dates: list[date] | None = None


class RecurringToggleDate(InputModel):
    day: date


class RecurringTaskResponse(ORMModel):
    id: uuid.UUID
    task_name: str
    project_name: str
    task_details: str
    assigned_to_employee_id: uuid.UUID | None
    department_id: uuid.UUID | None = None
    reporter_user_id: uuid.UUID | None = None
    created_by_user_id: uuid.UUID | None = None
    priority: TaskPriority
    allotted_time: float | None
    start_date: date
    end_date: date | None
    weekdays: list[int]
    excluded_dates: list[str]
    is_active: bool
    created_at: datetime



class RecurringToggleResponse(BaseModel):
    action: Literal["included", "excluded"]
    date: date
    definition: RecurringTaskResponse

class TaskDepartmentOption(InputModel):
    """A department any task user may open or address work to (HRMS lists every department)."""
    id: uuid.UUID
    name: str
    employee_count: int = 0


class TaskReporterOption(InputModel):
    user_id: uuid.UUID
    name: str
    role: UserRole
    department_name: str | None = None
    team_lead_order: int | None = None
    # Not an admin or team lead: listed because an employee reports to them.
    is_reporting_to: bool = False


class TaskUpdate(InputModel):
    """Edit / reassign. Every field optional; only those sent are changed."""

    task_name: Annotated[str, Field(min_length=1, max_length=255)] | None = None
    assigned_to_employee_id: uuid.UUID | None = None
    department_id: uuid.UUID | None = None
    reporter_user_id: uuid.UUID | None = None
    project_name: Annotated[str, Field(max_length=255)] | None = None
    task_details: Annotated[str, Field(max_length=5000)] | None = None
    priority: TaskPriority | None = None
    start_date: date | None = None
    due_date: date | None = None
    due_time: time | None = None
    allotted_time: Annotated[float, Field(ge=0, le=100000)] | None = None
    status: TaskStatus | None = None
    # With a status-only change on a multi-assignee task: whose assignment to change.
    assignment_id: uuid.UUID | None = None


class TaskSubmit(InputModel):
    task_sheet_link: Annotated[str, Field(max_length=5000)] = ""
    employee_remarks: Annotated[str, Field(max_length=5000)] = ""


class TaskApprove(InputModel):
    assignment_id: uuid.UUID | None = None
    quality_of_task: TaskQuality
    rating: Annotated[int, Field(ge=1, le=5)] | None = None
    admin_remarks: Annotated[str, Field(max_length=2000)] = ""


class TaskRework(InputModel):
    assignment_id: uuid.UUID | None = None
    admin_remarks: Annotated[str, Field(max_length=2000)] = ""


class TaskCancel(InputModel):
    cancel_reason: Annotated[str, Field(max_length=2000)] = ""


class DepartmentTaskDecision(InputModel):
    decision: Literal["APPROVE", "REJECT"]
    assigned_to_employee_id: uuid.UUID | None = None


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


class TaskAssigneeInfo(BaseModel):
    """One person's share of a multi-assignee task."""

    assignment_id: uuid.UUID
    employee_id: uuid.UUID
    name: str
    employee_code: str = ""
    allotted_time: float
    status: TaskStatus
    total_time_taken: float = 0
    task_sheet_link: str = ""
    employee_remarks: str = ""
    submitted_date: datetime | None = None
    quality_of_task: TaskQuality | None = None
    rating: int | None = None
    reviewer_remarks: str = ""
    reviewed_date: datetime | None = None
    rework_count: int = 0


class TaskResponse(ORMModel):
    id: uuid.UUID
    task_code: str
    sub_task_code: str | None
    department_id: uuid.UUID | None
    department: str
    department_name: str | None
    project_name: str
    task_name: str
    task_details: str
    assigned_to_employee_id: uuid.UUID | None
    assigned_to_admin_user_id: uuid.UUID | None
    assignee_name: str
    assignee_code: str
    assigned_by_user_id: uuid.UUID | None
    assigned_by_name: str | None
    created_by_user_id: uuid.UUID | None = None
    created_by_name: str | None = None
    reporter_user_id: uuid.UUID | None
    reporter_name: str | None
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
    approved_by_name: str | None = None
    rework_count: int
    cancel_reason: str
    department_request_status: str
    department_request_decided_by_user_id: uuid.UUID | None
    department_request_recipient_employee_id: uuid.UUID | None
    department_request_decided_at: datetime | None
    task_creation_attachments: list[dict]
    attachments: list[TaskAttachmentResponse] = []
    last_activity: datetime | None
    recurring_source_id: uuid.UUID | None
    generated_for_date: date | None
    created_at: datetime
    updated_at: datetime
    # HRMS parity extras.
    created_by_role: UserRole | None = None
    created_by_department_id: uuid.UUID | None = None
    is_external: bool = False
    department_request_recipient_name: str | None = None
    # Set when this row is one person's assignment of a shared task (their own status, time and review).
    assignment_id: uuid.UUID | None = None
    assignees: list[TaskAssigneeInfo] = []
    inter_team_workflow_id: uuid.UUID | None = None
    inter_team_code: str | None = None
    inter_team_sequence: int | None = None
    inter_team_total_steps: int | None = None
    inter_team_current_step: int | None = None
    inter_team_status: str | None = None
    inter_team_is_active: bool = False


class InterTeamStepInput(InputModel):
    task_name: Annotated[str, Field(min_length=1, max_length=255)]
    assigned_to_employee_id: uuid.UUID
    task_details: Annotated[str, Field(max_length=5000)] = ""
    priority: TaskPriority = TaskPriority.MEDIUM
    allotted_hours: Annotated[int, Field(ge=0, le=100000)] = 0
    allotted_minutes: Annotated[int, Field(ge=0, le=59)] = 0
    start_date: date | None = None
    due_date: date | None = None
    due_time: time | None = None
    reporter_user_id: uuid.UUID | None = None


class InterTeamCreate(InputModel):
    project_name: Annotated[str, Field(min_length=1, max_length=255)]
    department_id: uuid.UUID
    workspace_scope: WorkspaceScope = "mine"
    series: Annotated[list[InterTeamStepInput], Field(min_length=1, max_length=20)]


class InterTeamCreateResponse(BaseModel):
    inter_team_workflow_id: uuid.UUID
    inter_team_code: str
    project_name: str
    total_steps: int
    steps: list["TaskResponse"]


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


class TaskAuditHistoryResponse(ORMModel):
    """Task-level activity row for an employee's own audit history."""

    id: uuid.UUID
    task_id: uuid.UUID
    task_code: str
    sub_task_code: str | None
    task_name: str
    actor_user_id: uuid.UUID | None
    actor_name: str | None
    actor_role: UserRole | None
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


class TaskProjectCreate(InputModel):
    project_name: Annotated[str, Field(min_length=1, max_length=255)]
    department_id: uuid.UUID | None = None
    mode: TaskProjectMode = TaskProjectMode.NORMAL


class TaskProjectResponse(ORMModel):
    id: uuid.UUID
    project_name: str
    department_id: uuid.UUID | None
    department_name: str | None
    mode: TaskProjectMode
    created_by_user_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class TaskRequestCreate(InputModel):
    content: Annotated[str, Field(min_length=1, max_length=10000)]
    recipient_department_id: uuid.UUID | None = None
    recipient_user_id: uuid.UUID | None = None
    recipient_employee_id: uuid.UUID | None = None


class TaskRequestDecision(InputModel):
    decision: Literal["ACCEPT", "REJECT"]
    rejection_reason: Annotated[str, Field(max_length=2000)] = ""


class TaskRequestResponseInput(InputModel):
    content: Annotated[str, Field(max_length=10000)] = ""


class TaskRequestRoundCreate(InputModel):
    rework_content: Annotated[str, Field(min_length=1, max_length=10000)]


class TaskRequestAttachmentCreate(InputModel):
    filename: Annotated[str, Field(min_length=1, max_length=255)]
    content_type: Annotated[str, Field(max_length=100)] = "application/octet-stream"
    content_base64: Annotated[str, Field(min_length=1, max_length=14000000)]
    kind: TaskRequestAttachmentKind = TaskRequestAttachmentKind.REQUEST
    round_id: uuid.UUID | None = None


class TaskRequestAttachmentResponse(ORMModel):
    id: uuid.UUID
    task_request_id: uuid.UUID
    round_id: uuid.UUID | None
    kind: TaskRequestAttachmentKind
    filename: str
    content_type: str
    size_bytes: int
    uploaded_by_user_id: uuid.UUID | None
    created_at: datetime


class TaskRequestRoundResponse(ORMModel):
    id: uuid.UUID
    task_request_id: uuid.UUID
    round_number: int
    rework_content: str
    response_content: str
    responded_at: datetime | None
    created_at: datetime


class TaskRequestResponseModel(ORMModel):
    id: uuid.UUID
    task_id: uuid.UUID
    task_code: str
    sub_task_code: str | None = None
    task_name: str
    created_by_user_id: uuid.UUID | None
    created_by_name: str
    created_by_department: str = ""
    recipient_department_id: uuid.UUID | None
    recipient_user_id: uuid.UUID | None
    recipient_employee_id: uuid.UUID | None
    recipient_name: str
    recipient_department: str = ""
    decision_status: TaskRequestStatus
    rejection_reason: str
    decided_by_user_id: uuid.UUID | None
    decided_at: datetime | None
    content: str
    attachment: str
    attachment_name: str
    attachment_size: int | None
    response_content: str
    response_attachment: str
    response_attachment_name: str
    response_attachment_size: int | None
    responded_at: datetime | None
    attachments: list[TaskRequestAttachmentResponse] = Field(default_factory=list)
    rounds: list[TaskRequestRoundResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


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


class AdminReportTask(InputModel):
    id: uuid.UUID
    task_code: str
    sub_task_code: str | None
    task_name: str
    assigned_to_name: str | None
    assigned_by_name: str | None
    priority: TaskPriority
    status: TaskStatus
    total_time_taken: float
    allotted_time: float | None
    assigned_date: date | None
    quality_of_task: TaskQuality | None
    rating: int | None


class WeeklyAllocationEmployeeOption(InputModel):
    id: uuid.UUID
    name: str
    department: str | None


class AdminReport(InputModel):
    summary: AdminReportSummary
    by_status: list[ReportStatusCount]
    by_employee: list[ReportEmployeeStat]
    by_department: list[ReportDepartmentStat]
    employees: list[WeeklyAllocationEmployeeOption] = Field(default_factory=list)
    tasks: list[AdminReportTask] = Field(default_factory=list)


class MyReportSummary(CapacityMetrics):
    total_tasks: int
    completed: int
    completion_rate: float
    overdue: int
    total_hours: float
    avg_rating: float | None


class MyReportTask(InputModel):
    id: uuid.UUID
    task_code: str
    sub_task_code: str | None
    task_name: str
    priority: TaskPriority
    status: TaskStatus
    total_time_taken: float
    allotted_time: float | None
    assigned_date: date | None
    quality_of_task: TaskQuality | None
    rating: int | None


class MyReport(InputModel):
    summary: MyReportSummary
    by_status: list[ReportStatusCount]
    by_quality: list[ReportQualityCount]
    tasks: list[MyReportTask] = Field(default_factory=list)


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


class WeeklyAllocationTask(InputModel):
    id: uuid.UUID
    task_code: str
    sub_task_code: str | None
    task_name: str
    allotted_time: float
    assignee_name: str
    priority: TaskPriority
    status: TaskStatus


class WeeklyAllocationEmployeeDay(InputModel):
    employee_id: uuid.UUID
    employee_name: str
    department: str
    date: date
    day_name: str
    full_day_name: str
    is_working_day: bool
    assigned_hours: float
    target_hours: float
    task_count: int
    tasks: list[WeeklyAllocationTask]


class WeeklyAllocationDay(InputModel):
    date: date
    day_name: str
    full_day_name: str
    is_working_day: bool
    target_hours: float
    team_target_hours: float
    assigned_hours: float
    average_assigned_hours: float
    available_hours: float
    overtime_hours: float
    task_count: int
    tasks: list[WeeklyAllocationTask]


class WeeklyAllocationReport(InputModel):
    actor_name: str
    selected_employee_id: uuid.UUID | None
    is_aggregate: bool
    active_employee_count: int
    employees: list[WeeklyAllocationEmployeeOption]
    week_start: date
    week_end: date
    week_label: str
    total_week_assigned_hours: float
    average_week_assigned_hours: float
    total_week_capacity_hours: float
    week_capacity_percentage: float
    total_working_days: int
    days_meeting_target: int
    month_name: str
    month_assigned_hours: float
    month_capacity_hours: float
    month_capacity_percentage: float
    month_remaining_hours: float
    month_working_days: int
    days: list[WeeklyAllocationDay]
    employee_days: list[WeeklyAllocationEmployeeDay]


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


class WorkTimelineEvent(InputModel):
    id: str
    type: Literal["work", "break", "another_reason"]
    task_id: uuid.UUID
    task_code: str
    sub_task_code: str | None = None
    task_name: str
    start_time: datetime
    end_time: datetime
    duration_seconds: int
    duration_minutes: float
    label: str
    break_option: str = ""
    break_duration_minutes: int | None = None
    reason: str = ""
    is_active: bool = False


class WorkTimelineDayData(InputModel):
    date: date
    day_name: str
    actor_id: uuid.UUID
    actor_name: str
    department: str
    work_hours: float
    work_minutes: int
    break_hours: float
    break_minutes: int
    another_reason_hours: float
    another_reason_minutes: int
    untracked_hours: float
    untracked_minutes: int
    total_logged_hours: float
    work_target_met: bool
    break_exceeded: bool
    break_allowance_remaining_minutes: int
    events: list[WorkTimelineEvent] = Field(default_factory=list)


class WorkTimelineStandardBreak(InputModel):
    name: str
    start: str
    end: str
    alt_start: str | None = None
    alt_end: str | None = None
    duration_minutes: int


class WorkTimelineOfficeSchedule(InputModel):
    start_time: str
    end_time: str
    total_office_hours: float
    target_work_hours: float
    break_allowance_hours: float
    standard_breaks: list[WorkTimelineStandardBreak]


class WorkTimelineReport(InputModel):
    view_type: Literal["all_employees", "day", "week"]
    date: date
    office_schedule: WorkTimelineOfficeSchedule
    employees_options: list[WeeklyAllocationEmployeeOption] = Field(default_factory=list)
    employees: list[WorkTimelineDayData] = Field(default_factory=list)
    days: list[WorkTimelineDayData] = Field(default_factory=list)
    data: WorkTimelineDayData | None = None
    current_day: WorkTimelineDayData | None = None
