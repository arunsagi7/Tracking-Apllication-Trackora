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


class ActiveSessionResponse(BaseModel):
    active: bool
    task_id: uuid.UUID | None = None
    task_code: str | None = None
    task_name: str | None = None
    session: TimerSessionResponse | None = None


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


class AdminReportSummary(InputModel):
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


class MyReportSummary(InputModel):
    total_tasks: int
    completed: int
    completion_rate: float
    total_hours: float
    avg_rating: float | None


class MyReport(InputModel):
    summary: MyReportSummary
    by_status: list[ReportStatusCount]
    by_quality: list[ReportQualityCount]
