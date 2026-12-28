import uuid
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Response, status

from app.api.deps import (
    CurrentUserDep, DbDep, ManagerDep, TeamLeadDep, TaskCreatorDep, TaskManagerDep, PaginationDep,
    TaskCollaborationServiceDep, TaskKpiServiceDep, TaskPerformanceServiceDep, TaskReportServiceDep, TaskServiceDep,
)
from app.models.task import TaskPriority, TaskStatus
from app.models.task_activity import TaskActivityAction
from app.models.task_correction import CorrectionStatus
from app.models.task_collaboration import TaskProjectMode
from app.schemas.common import Page
from app.schemas.task import (
    TaskRequestRecipient,
    AdminReport,
    AllocationPoint,
    TaskOverview,
    ProjectSummary,
    MyReport,
    TimelinePoint,
    ActiveSessionResponse,
    CorrectionCreate,
    CorrectionDecision,
    CorrectionResponse,
    TaskActivityResponse,
    TaskAuditHistoryResponse,
    TaskApprove,
    TaskCommentCreate,
    TaskCommentResponse,
    TaskAttachmentCreate,
    TaskAttachmentResponse,
    TaskCancel,
    TaskCreate,
    DepartmentTaskDecision,
    TaskPauseInput,
    TaskResponse,
    TaskDepartmentOption,
    TaskReporterOption,
    TaskRework,
    TaskSubmit,
    TaskUpdate,
    TimerSessionResponse,
    WeeklyAllocationReport,
    WorkTimelineReport,
    RecurringTaskCreate,
    RecurringTaskReject,
    RecurringTaskResponse,
    RecurringTaskUpdate,
    RecurringToggleDate,
    RecurringToggleResponse,
    AdopsFlowCreate,
    AdopsFlowCreateResponse,
    InterTeamCreate,
    InterTeamCreateResponse,
    PerformanceReport,
    WorkScheduleResponse,
    WorkScheduleUpdate,
    TaskProjectCreate,
    TaskProjectResponse,
    TaskRequestAttachmentCreate,
    TaskRequestAttachmentResponse,
    TaskRequestCreate,
    TaskRequestDecision,
    TaskRequestResponseInput,
    TaskRequestResponseModel,
    TaskRequestRoundCreate,
    TaskRequestRoundResponse,
)
from app.schemas.task_kpi import (
    NormalWeeklyKpi, RecurringKpiGroup, RecurringKpiTargetCreate, RecurringKpiTargetUpdate, WeeklyKpiOverrideInput,
    WeeklyKpiOverrideResponse,
)
from app.services.task_work_schedule import get_work_schedule, save_work_schedule

router = APIRouter()

StatusFilter = Annotated[
    TaskStatus | None, Query(alias="status", description="Filter by a single task status")
]

# Board buckets -> status sets (disjoint; mirrors the overview/summary buckets).
_BUCKETS: dict[str, list[TaskStatus]] = {
    "backlog": [TaskStatus.NOT_STARTED, TaskStatus.ON_HOLD],
    "active": [TaskStatus.IN_PROGRESS, TaskStatus.PAUSED, TaskStatus.REWORK_NEEDED],
    "review": [TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED],
    "completed": [TaskStatus.COMPLETED],
}
Bucket = Literal["all", "backlog", "active", "review", "completed"]


@router.get("/projects", response_model=list[TaskProjectResponse], summary="List task projects")
def list_task_projects(
    _: CurrentUserDep,
    service: TaskCollaborationServiceDep,
    department_id: Annotated[uuid.UUID | None, Query()] = None,
    mode: Annotated[TaskProjectMode | None, Query()] = None,
):
    return service.list_projects(department_id=department_id, mode=mode)


@router.get("/department-options", response_model=list[TaskDepartmentOption],
            summary="Every department, for task boards and task forms (team leads and employees included)")
def task_department_options(_: TaskCreatorDep, service: TaskServiceDep):
    return service.department_options()


@router.get("/reporter-options", response_model=list[TaskReporterOption], summary="Task reporters available to the signed-in account")
def task_reporter_options(
    _: TaskCreatorDep,
    service: TaskServiceDep,
    department_id: Annotated[uuid.UUID | None, Query()] = None,
):
    return service.reporter_options(department_id)


@router.post("/projects", response_model=TaskProjectResponse, status_code=status.HTTP_201_CREATED,
             summary="Create a task project")
def create_task_project(data: TaskProjectCreate, _: TaskManagerDep, service: TaskCollaborationServiceDep):
    return service.create_project(data)


@router.delete("/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete a project (its creator only) while no work is recorded on its tasks")
def delete_task_project(project_id: uuid.UUID, _: TaskManagerDep, service: TaskCollaborationServiceDep):
    service.delete_project(project_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/request-recipients", response_model=list[TaskRequestRecipient],
            summary="People a task request can be sent to: a department's active employees, or the admins")
def task_request_recipients(
    _: CurrentUserDep,
    service: TaskCollaborationServiceDep,
    department_id: Annotated[uuid.UUID | None, Query()] = None,
    admins: Annotated[bool, Query()] = False,
):
    return service.request_recipients(department_id=department_id, admins=admins)


@router.get("/requests/inbox", response_model=list[TaskRequestResponseModel], summary="List task requests sent or received")
def task_request_inbox(
    _: CurrentUserDep,
    service: TaskCollaborationServiceDep,
    direction: Annotated[Literal["sent", "received"], Query()] = "received",
    bucket: Annotated[Literal["pending", "completed"] | None, Query()] = None,
):
    return service.list_inbox(sent=direction == "sent", bucket=bucket)


@router.post("/requests/{request_id}/decision", response_model=TaskRequestResponseModel,
             summary="Requester accepts, sends for rework, or closes a submitted response")
def decide_task_request(request_id: uuid.UUID, data: TaskRequestDecision, _: CurrentUserDep,
                        service: TaskCollaborationServiceDep):
    return service.decide_request(request_id, data)


@router.post("/requests/{request_id}/respond", response_model=TaskRequestResponseModel,
             summary="Submit a response to an accepted task request")
def respond_task_request(request_id: uuid.UUID, data: TaskRequestResponseInput, _: CurrentUserDep,
                         service: TaskCollaborationServiceDep):
    return service.respond(request_id, data)


@router.post("/requests/{request_id}/rounds", response_model=TaskRequestResponseModel,
             summary="Request follow-up work on a task request")
def add_task_request_round(request_id: uuid.UUID, data: TaskRequestRoundCreate, _: CurrentUserDep,
                           service: TaskCollaborationServiceDep):
    return service.add_round(request_id, data)


@router.post("/requests/{request_id}/attachments", response_model=TaskRequestAttachmentResponse,
             status_code=status.HTTP_201_CREATED, summary="Attach a file to a task request")
def add_task_request_attachment(request_id: uuid.UUID, data: TaskRequestAttachmentCreate, _: CurrentUserDep,
                                service: TaskCollaborationServiceDep):
    return service.add_attachment(request_id, data)


@router.get("/requests/{request_id}/attachments/{attachment_id}/download", summary="Download a task request file")
def download_task_request_attachment(request_id: uuid.UUID, attachment_id: uuid.UUID, _: CurrentUserDep,
                                     service: TaskCollaborationServiceDep):
    attachment = service.get_attachment(request_id, attachment_id)
    filename = attachment.filename.replace('"', "_").replace("\r", "_").replace("\n", "_")
    return Response(
        content=attachment.data,
        media_type=attachment.content_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "X-Content-Type-Options": "nosniff"},
    )


@router.post("/", response_model=TaskResponse, status_code=status.HTTP_201_CREATED,
             summary="Create and assign a task (ADMIN, MANAGER, TEAM_LEAD for direct reports)")
def create_task(data: TaskCreate, _: TaskCreatorDep, service: TaskServiceDep):
    return service.create(data)


@router.post("/recurring", response_model=RecurringTaskResponse, status_code=status.HTTP_201_CREATED)
def create_recurring_task(data: RecurringTaskCreate, _: TaskCreatorDep, service: TaskServiceDep):
    return service.create_recurring(data)


Scope = Literal["mine", "team", "department", "department_mine", "department_requests"]


@router.get("/recurring", response_model=list[RecurringTaskResponse],
            summary="Recurring schedules (HRMS Schedule tab): admins all; team leads team/department; others their own")
def list_recurring_tasks(
    _: CurrentUserDep, service: TaskServiceDep,
    scope: Annotated[Scope, Query()] = "mine",
    department_id: Annotated[uuid.UUID | None, Query()] = None,
    project_name: Annotated[str, Query(max_length=255)] = "",
):
    return service.list_recurring_definitions(scope, department_id, project_name)


@router.get("/recurring/{definition_id}", response_model=RecurringTaskResponse, summary="One recurring schedule")
def get_recurring_task(definition_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.get_recurring(definition_id)


@router.get("/recurring/{definition_id}/history", response_model=list[TaskResponse],
            summary="Every occurrence of one recurring task, newest first")
def recurring_task_history(definition_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.recurring_history(definition_id)


@router.patch("/recurring/{definition_id}", response_model=RecurringTaskResponse,
              summary="Edit a recurring schedule (creator only); not-started future occurrences follow it")
def update_recurring_task(definition_id: uuid.UUID, data: RecurringTaskUpdate, _: CurrentUserDep, service: TaskServiceDep):
    return service.update_recurring(definition_id, data)


@router.post("/recurring/{definition_id}/toggle-date", response_model=RecurringToggleResponse,
             summary="Skip one date of a schedule, or include it again (creator only)")
def toggle_recurring_date(definition_id: uuid.UUID, data: RecurringToggleDate, _: CurrentUserDep, service: TaskServiceDep):
    return service.toggle_recurring_date(definition_id, data.day)


@router.post("/recurring/{definition_id}/stop", status_code=status.HTTP_204_NO_CONTENT,
             summary="Stop a recurring schedule (creator only)")
def stop_recurring_task(definition_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    service.stop_recurring(definition_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/workspace", response_model=list[TaskResponse],
            summary="HRMS task workspace: one list per scope, tab (bucket) and mode")
def task_workspace(
    _: CurrentUserDep,
    service: TaskServiceDep,
    scope: Annotated[Scope, Query()] = "mine",
    bucket: Annotated[Literal["all", "active", "submitted", "review", "completed", "backlog", "external",
                              "approved_requests", "rejected_requests"], Query()] = "all",
    mode: Annotated[Literal["normal", "recurring", "interteam", "all"], Query()] = "all",
    department_id: Annotated[uuid.UUID | None, Query()] = None,
    project_name: Annotated[str, Query(max_length=255)] = "",
    outcome_status: Annotated[Literal["", "approved", "rejected"], Query()] = "",
    request_status: Annotated[Literal["pending", "rejected"], Query()] = "pending",
):
    return service.list_workspace(
        scope=scope, bucket=bucket, mode=mode, department_id=department_id, project_name=project_name,
        outcome_status=outcome_status, request_status=request_status,
    )


@router.get("/review-queue", response_model=list[TaskResponse],
            summary="Work waiting on my review (admins/managers: all; team leads: direct reports and own workflows)")
def review_queue(_: CurrentUserDep, service: TaskServiceDep):
    return service.review_queue()


@router.post("/inter-team", response_model=InterTeamCreateResponse, status_code=status.HTTP_201_CREATED,
             summary="Create an ordered inter-team workflow (ITASK) of 1-20 series")
def create_inter_team(data: InterTeamCreate, _: TaskManagerDep, service: TaskServiceDep):
    return service.create_interteam(data)


@router.post("/inter-team/adops", response_model=AdopsFlowCreateResponse, status_code=status.HTTP_201_CREATED,
             summary="Create an AdOps Team Flow: parallel projects that unlock one final task")
def create_adops_flow(data: AdopsFlowCreate, _: TaskManagerDep, service: TaskServiceDep):
    return service.create_adops_flow(data)


@router.get("/settings/work-schedule", response_model=WorkScheduleResponse,
            summary="Company work schedule behind task capacity and KPI targets")
def read_work_schedule(user: ManagerDep, db: DbDep):
    return get_work_schedule(db, user.organization_id)


@router.put("/settings/work-schedule", response_model=WorkScheduleResponse, summary="Change the company work schedule")
def update_work_schedule(data: WorkScheduleUpdate, user: ManagerDep, db: DbDep):
    return save_work_schedule(db, user, data)


@router.get("/", response_model=Page[TaskResponse],
            summary="Tasks to manage (ADMIN and MANAGER: whole org; TEAM_LEAD: direct reports)")
def list_tasks(_: TaskManagerDep, service: TaskServiceDep, pagination: PaginationDep, status_filter: StatusFilter = None,
               mode: Annotated[Literal["normal", "recurring"], Query()] = "normal",
               unassigned: Annotated[bool, Query()] = False):
    statuses = [status_filter] if status_filter else None
    items, total = service.list_for_review(pagination.offset, pagination.page_size, statuses, recurring=mode == "recurring", unassigned_only=unassigned)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/team", response_model=Page[TaskResponse], summary="Team Lead tasks for direct reports")
def list_team_tasks(_: TeamLeadDep, service: TaskServiceDep, pagination: PaginationDep, status_filter: StatusFilter = None,
                    mode: Annotated[Literal["normal", "recurring"], Query()] = "normal",
                    unassigned: Annotated[bool, Query()] = False):
    statuses = [status_filter] if status_filter else None
    items, total = service.list_for_review(pagination.offset, pagination.page_size, statuses, recurring=mode == "recurring", unassigned_only=unassigned)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/department-requests", response_model=Page[TaskResponse], summary="List incoming cross-department task requests")
def department_task_requests(
    _: TaskManagerDep,
    service: TaskServiceDep,
    pagination: PaginationDep,
    request_status: Annotated[Literal["pending", "approved", "rejected"], Query(alias="status")] = "pending",
    mode: Annotated[Literal["normal", "recurring"], Query()] = "normal",
):
    items, total = service.list_department_requests(request_status, pagination.offset, pagination.page_size, recurring=mode == "recurring")
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.post("/{task_id}/department-decision", response_model=TaskResponse, summary="Approve or reject an incoming department task")
def decide_department_task(task_id: uuid.UUID, data: DepartmentTaskDecision, _: TaskManagerDep, service: TaskServiceDep):
    return service.decide_department_request(task_id, data)


@router.get("/mine", response_model=Page[TaskResponse], summary="My assigned tasks")
def my_tasks(_: CurrentUserDep, service: TaskServiceDep, pagination: PaginationDep, status_filter: StatusFilter = None,
             mode: Annotated[Literal["normal", "recurring"], Query()] = "normal"):
    statuses = [status_filter] if status_filter else None
    items, total = service.list_mine(pagination.offset, pagination.page_size, statuses, recurring=mode == "recurring")
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/reports", response_model=AdminReport,
            summary="Task report (ADMIN: whole org; MANAGER: own department; TEAM_LEAD: direct reports)")
def task_report(
    _: TaskManagerDep,
    service: TaskReportServiceDep,
    employee_id: Annotated[uuid.UUID | None, Query()] = None,
    status_filter: Annotated[TaskStatus | None, Query(alias="status")] = None,
    priority: Annotated[TaskPriority | None, Query()] = None,
    date_from: Annotated[date | None, Query()] = None,
    date_to: Annotated[date | None, Query()] = None,
):
    return service.report_admin(
        employee_id=employee_id, status=status_filter, priority=priority, date_from=date_from, date_to=date_to
    )


@router.get("/reports/mine", response_model=MyReport, summary="My task report")
def my_report(_: CurrentUserDep, service: TaskReportServiceDep):
    return service.report_mine()


@router.get("/reports/monthly-performance", response_model=PerformanceReport,
            summary="KPI: closed months and annual score (admins and managers: anyone; others: their own)")
def monthly_performance(
    _: CurrentUserDep,
    service: TaskPerformanceServiceDep,
    year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
    employee_id: Annotated[uuid.UUID | None, Query()] = None,
):
    return service.report_performance(year=year, employee_id=employee_id)


@router.get("/kpi/normal-weekly", response_model=NormalWeeklyKpi,
            summary="Weekly KPI of non-recurring work (admins and managers: everyone; others: their own)")
def normal_weekly_kpi(_: CurrentUserDep, service: TaskKpiServiceDep,
                      year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
                      employee_id: Annotated[uuid.UUID | None, Query()] = None):
    return service.normal_weekly(year, employee_id)


@router.put("/kpi/normal-weekly/override", response_model=WeeklyKpiOverrideResponse,
            summary="Replace one week's calculated KPI (ADMIN, MANAGER)")
def save_weekly_kpi_override(data: WeeklyKpiOverrideInput, _: ManagerDep, service: TaskKpiServiceDep):
    return service.save_override(data)


@router.delete("/kpi/normal-weekly/override", status_code=status.HTTP_204_NO_CONTENT,
               summary="Go back to the calculated KPI of a week (ADMIN, MANAGER)")
def delete_weekly_kpi_override(employee_id: uuid.UUID, week_start: date, _: ManagerDep, service: TaskKpiServiceDep):
    service.delete_override(employee_id, week_start)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/kpi/recurring-targets", response_model=list[RecurringKpiGroup],
            summary="Monthly recurring KPI targets (admins and managers: everyone; others: their own)")
def list_recurring_kpi_targets(_: CurrentUserDep, service: TaskKpiServiceDep,
                               employee_id: Annotated[uuid.UUID | None, Query()] = None):
    return service.recurring_targets(employee_id)


@router.post("/kpi/recurring-targets", response_model=RecurringKpiGroup, status_code=status.HTTP_201_CREATED,
             summary="Create a target for an upcoming month (ADMIN, MANAGER)")
def create_recurring_kpi_target(data: RecurringKpiTargetCreate, _: ManagerDep, service: TaskKpiServiceDep):
    return service.create_target(data)


@router.patch("/kpi/recurring-targets/{target_id}", response_model=RecurringKpiGroup,
              summary="Pause or resume a target, or set its incentive (ADMIN, MANAGER)")
def update_recurring_kpi_target(target_id: uuid.UUID, data: RecurringKpiTargetUpdate, _: ManagerDep,
                                service: TaskKpiServiceDep):
    return service.update_target(target_id, data)


@router.delete("/kpi/recurring-targets/{target_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete a target (ADMIN, MANAGER)")
def delete_recurring_kpi_target(target_id: uuid.UUID, _: ManagerDep, service: TaskKpiServiceDep):
    service.delete_target(target_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/reports/daily-timeline", response_model=list[TimelinePoint],
            summary="Per-day work & break seconds (dashboard chart); employee_id scoped by role")
def daily_timeline(
    _: CurrentUserDep,
    service: TaskReportServiceDep,
    employee_id: Annotated[uuid.UUID | None, Query()] = None,
    days: Annotated[int, Query(ge=1, le=31)] = 7,
):
    return service.work_timeline(employee_id=employee_id, days=days)


@router.get("/reports/assigned-hours", response_model=list[AllocationPoint],
            summary="Per-day assigned hours vs capacity (dashboard chart); employee_id scoped by role")
def assigned_hours(
    _: CurrentUserDep,
    service: TaskReportServiceDep,
    employee_id: Annotated[uuid.UUID | None, Query()] = None,
    days: Annotated[int, Query(ge=1, le=31)] = 7,
):
    return service.assigned_hours(employee_id=employee_id, days=days)


@router.get("/reports/weekly-allocation", response_model=WeeklyAllocationReport,
            summary="Week and month assigned task hours vs organization capacity")
def weekly_allocation(
    _: CurrentUserDep,
    service: TaskReportServiceDep,
    week_date: Annotated[date, Query(description="Any date within the requested week")],
    employee_id: Annotated[uuid.UUID | None, Query()] = None,
):
    return service.weekly_allocation(week_date=week_date, employee_id=employee_id)


@router.get("/reports/work-timeline", response_model=WorkTimelineReport,
            summary="Daily/weekly work, break, and pause timeline from task timer sessions and pause logs")
def work_timeline_detail(
    _: CurrentUserDep,
    service: TaskReportServiceDep,
    target_date: Annotated[date | None, Query(alias="date")] = None,
    mode: Annotated[Literal["day", "week"], Query()] = "day",
    employee_id: Annotated[uuid.UUID | None, Query()] = None,
    tz_offset: Annotated[int | None, Query(ge=-840, le=840)] = None,
):
    return service.detailed_work_timeline(
        target_date=target_date, mode=mode, employee_id=employee_id, tz_offset=tz_offset
    )


@router.get("/overview", response_model=TaskOverview,
            summary="Projects/Boards overview (ADMIN: org; MANAGER: own dept; TEAM_LEAD: direct reports)")
def task_overview(_: TaskManagerDep, service: TaskReportServiceDep):
    return service.task_overview()


@router.get("/project-tasks", response_model=Page[TaskResponse],
            summary="Tasks in one department+project (board view). Omit department_id for the No-department bucket.")
def project_tasks(
    _: TaskManagerDep,
    service: TaskServiceDep,
    pagination: PaginationDep,
    department_id: Annotated[uuid.UUID | None, Query()] = None,
    project_name: Annotated[str, Query(max_length=255)] = "",
    bucket: Annotated[Bucket, Query(description="Board bucket: all | backlog | active | review | completed")] = "all",
    status_filter: StatusFilter = None,
    mode: Annotated[Literal["normal", "recurring"] | None, Query()] = None,
    all_projects: Annotated[bool, Query()] = False,
    unassigned_only: Annotated[bool, Query()] = False,
    latest_per_series: Annotated[bool, Query(description="Recurring mode: only the newest matching day of each schedule")] = False,
):
    if bucket != "all":
        statuses: list[TaskStatus] | None = _BUCKETS[bucket]
        if status_filter:
            if status_filter not in statuses:
                return Page.build([], 0, pagination.page, pagination.page_size)
            statuses = [status_filter]
    else:
        statuses = [status_filter] if status_filter else None
    items, total = service.list_project(
        department_id, project_name, statuses, pagination.offset, pagination.page_size,
        recurring=None if mode is None else mode == "recurring", all_projects=all_projects,
        unassigned_only=unassigned_only, bucket=bucket, latest_per_series=latest_per_series,
    )
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/project-summary", response_model=ProjectSummary,
            summary="Accurate per-project aggregates (status/priority/quality/totals) for the board Summary tab")
def project_summary(
    _: TaskManagerDep,
    service: TaskReportServiceDep,
    department_id: Annotated[uuid.UUID | None, Query()] = None,
    project_name: Annotated[str, Query(max_length=255)] = "",
    employee_id: Annotated[uuid.UUID | None, Query()] = None,
    reporter_user_id: Annotated[uuid.UUID | None, Query()] = None,
    priority: Annotated[TaskPriority | None, Query()] = None,
    task_status: Annotated[TaskStatus | None, Query(alias="status")] = None,
    all_projects: Annotated[bool, Query()] = False,
    mode: Annotated[Literal["normal", "recurring"] | None, Query()] = None,
):
    return service.project_summary(
        department_id, project_name, employee_id, all_projects=all_projects,
        reporter_user_id=reporter_user_id, priority=priority, status=task_status,
        recurring=None if mode is None else mode == "recurring",
    )


@router.get("/department-tasks", response_model=Page[TaskResponse],
            summary="All of a department's tasks across projects (Trello projects-as-columns view)")
def department_tasks(
    _: TaskManagerDep,
    service: TaskServiceDep,
    pagination: PaginationDep,
    department_id: Annotated[uuid.UUID | None, Query()] = None,
    bucket: Annotated[Bucket, Query(description="Board bucket: all | backlog | active | review | completed")] = "all",
    mode: Annotated[Literal["normal", "recurring"] | None, Query()] = None,
):
    statuses = _BUCKETS[bucket] if bucket != "all" else None
    items, total = service.list_department(
        department_id, statuses, pagination.offset, pagination.page_size,
        recurring=None if mode is None else mode == "recurring",
    )
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.post("/corrections", response_model=CorrectionResponse, status_code=status.HTTP_201_CREATED,
             summary="Request a correction to a closed timer session (assignee)")
def request_correction(data: CorrectionCreate, _: CurrentUserDep, service: TaskServiceDep):
    return service.request_correction(data)


@router.get("/corrections", response_model=list[CorrectionResponse],
            summary="Correction requests (ADMIN: all; MANAGER: own dept; TEAM_LEAD: direct reports; EMPLOYEE: own)")
def list_corrections(
    _: CurrentUserDep,
    service: TaskServiceDep,
    status_filter: Annotated[CorrectionStatus | None, Query(alias="status")] = None,
):
    return service.list_corrections(status_filter)


@router.post("/corrections/{correction_id}/decision", response_model=CorrectionResponse,
             summary="Approve or reject a correction request (ADMIN, MANAGER, TEAM_LEAD for direct reports)")
def decide_correction(correction_id: uuid.UUID, data: CorrectionDecision, _: TaskManagerDep, service: TaskServiceDep):
    return service.decide_correction(correction_id, data)


@router.get("/active-session", response_model=ActiveSessionResponse, summary="My currently running timer, if any")
def active_session(_: CurrentUserDep, service: TaskServiceDep):
    return service.active_session()


@router.get("/audit-history", response_model=Page[TaskAuditHistoryResponse], summary="My task audit history")
def task_audit_history(
    _: CurrentUserDep,
    service: TaskServiceDep,
    pagination: PaginationDep,
    action: Annotated[TaskActivityAction | None, Query()] = None,
    search: Annotated[str | None, Query(max_length=100)] = None,
    date_from: Annotated[date | None, Query()] = None,
    date_to: Annotated[date | None, Query()] = None,
):
    items, total = service.list_audit_history(
        pagination.offset,
        pagination.page_size,
        action=action,
        search=search,
        date_from=date_from,
        date_to=date_to,
    )
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/audit-history/admin", response_model=Page[TaskAuditHistoryResponse], summary="Task audit history within the manager's task scope")
def task_admin_audit_history(
    _: TaskManagerDep,
    service: TaskServiceDep,
    pagination: PaginationDep,
    action: Annotated[TaskActivityAction | None, Query()] = None,
    search: Annotated[str | None, Query(max_length=100)] = None,
    date_from: Annotated[date | None, Query()] = None,
    date_to: Annotated[date | None, Query()] = None,
    actor_user_id: Annotated[uuid.UUID | None, Query()] = None,
):
    items, total = service.list_audit_history_admin(
        pagination.offset,
        pagination.page_size,
        action=action,
        search=search,
        date_from=date_from,
        date_to=date_to,
        actor_user_id=actor_user_id,
    )
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/{task_id}", response_model=TaskResponse, summary="One task (assignee or a manager/admin)")
def get_task(task_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.get_one(task_id)


@router.patch("/{task_id}", response_model=TaskResponse, summary="Edit or reassign a task (assignee may update status)")
def update_task(task_id: uuid.UUID, data: TaskUpdate, _: CurrentUserDep, service: TaskServiceDep):
    return service.update(task_id, data)


@router.post("/{task_id}/start", response_model=TaskResponse, summary="Start working (assignee)")
def start_task(task_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.start(task_id)


@router.post("/{task_id}/submit", response_model=TaskResponse, summary="Submit for review (assignee)")
def submit_task(task_id: uuid.UUID, data: TaskSubmit, _: CurrentUserDep, service: TaskServiceDep):
    return service.submit(task_id, data)


@router.post("/{task_id}/pause", response_model=TaskResponse, summary="Pause the timer / take a break (assignee)")
def pause_task(task_id: uuid.UUID, data: TaskPauseInput, _: CurrentUserDep, service: TaskServiceDep):
    return service.pause(task_id, data)


@router.post("/{task_id}/resume", response_model=TaskResponse, summary="Resume a paused or rework task (assignee)")
def resume_task(task_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.resume(task_id)


@router.get("/{task_id}/sessions", response_model=list[TimerSessionResponse], summary="Timer sessions of a task")
def task_sessions(task_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.list_sessions(task_id)


@router.get("/{task_id}/activity", response_model=list[TaskActivityResponse], summary="Audit trail of a task")
def task_activity(task_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.list_activity(task_id)


@router.post("/{task_id}/comments", response_model=TaskCommentResponse, status_code=status.HTTP_201_CREATED,
             summary="Add a comment to a task")
def add_comment(task_id: uuid.UUID, data: TaskCommentCreate, _: CurrentUserDep, service: TaskServiceDep):
    return service.add_comment(task_id, data)


@router.get("/{task_id}/comments", response_model=list[TaskCommentResponse], summary="Comments on a task")
def list_comments(task_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.list_comments(task_id)


@router.post("/{task_id}/requests", response_model=TaskRequestResponseModel, status_code=status.HTTP_201_CREATED,
             summary="Create a request associated with a task")
def create_task_request(task_id: uuid.UUID, data: TaskRequestCreate, _: CurrentUserDep,
                        service: TaskCollaborationServiceDep):
    return service.create_request(task_id, data)


@router.get("/{task_id}/requests", response_model=list[TaskRequestResponseModel],
            summary="List requests associated with a task")
def list_task_requests(task_id: uuid.UUID, _: CurrentUserDep, service: TaskCollaborationServiceDep):
    return service.list_task_requests(task_id)


@router.post("/{task_id}/review/approve", response_model=TaskResponse, summary="Approve a submitted task (ADMIN, MANAGER, TEAM_LEAD for direct reports)")
def approve_task(task_id: uuid.UUID, data: TaskApprove, _: TaskManagerDep, service: TaskServiceDep):
    return service.approve(task_id, data)


@router.post("/{task_id}/review/rework", response_model=TaskResponse, summary="Send a task back for rework (ADMIN, MANAGER, TEAM_LEAD for direct reports)")
def rework_task(task_id: uuid.UUID, data: TaskRework, _: TaskManagerDep, service: TaskServiceDep):
    return service.request_rework(task_id, data)


@router.post("/{task_id}/review/reject", response_model=TaskResponse,
             summary="Reject a submitted recurring occurrence for good (same reviewers as approve)")
def reject_recurring_task(task_id: uuid.UUID, data: RecurringTaskReject, _: TaskManagerDep, service: TaskServiceDep):
    return service.reject_recurring(task_id, data)


@router.post("/{task_id}/hold", response_model=TaskResponse, summary="Put a task on hold (ADMIN, MANAGER, TEAM_LEAD for direct reports)")
def hold_task(task_id: uuid.UUID, _: TaskManagerDep, service: TaskServiceDep):
    return service.hold(task_id)


@router.post("/{task_id}/release-hold", response_model=TaskResponse, summary="Release a held task (ADMIN, MANAGER, TEAM_LEAD for direct reports)")
def release_hold_task(task_id: uuid.UUID, _: TaskManagerDep, service: TaskServiceDep):
    return service.release_hold(task_id)


@router.post("/{task_id}/cancel", response_model=TaskResponse, summary="Cancel a task (ADMIN, MANAGER, TEAM_LEAD for direct reports)")
def cancel_task(task_id: uuid.UUID, data: TaskCancel, _: TaskManagerDep, service: TaskServiceDep):
    return service.cancel(task_id, data)


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete a task (its creator only); a recurring task deletes its schedule and occurrences")
def delete_task(task_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    service.delete(task_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{task_id}/attachments", response_model=TaskAttachmentResponse, status_code=status.HTTP_201_CREATED,
             summary="Attach a file (base64) to a task")
def add_attachment(task_id: uuid.UUID, data: TaskAttachmentCreate, _: CurrentUserDep, service: TaskServiceDep):
    return service.add_attachment(task_id, data)


@router.get("/{task_id}/attachments", response_model=list[TaskAttachmentResponse], summary="List a task's attachments")
def list_attachments(task_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.list_attachments(task_id)


@router.get("/{task_id}/attachments/{attachment_id}/download", summary="Download an attachment")
def download_attachment(task_id: uuid.UUID, attachment_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    att = service.get_attachment_for_download(task_id, attachment_id)
    safe_name = att.filename.replace("\\", "_").replace('"', "_").replace("\n", "_").replace("\r", "_")
    return Response(
        content=att.data,
        media_type=att.content_type or "application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}"'},
    )


@router.delete("/{task_id}/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete an attachment (uploader, or a manager/admin)")
def delete_attachment(task_id: uuid.UUID, attachment_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    service.delete_attachment(task_id, attachment_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
