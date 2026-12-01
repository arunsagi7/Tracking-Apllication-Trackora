import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query, Response, status

from app.api.deps import CurrentUserDep, ManagerDep, PaginationDep, TaskReportServiceDep, TaskServiceDep
from app.models.task import TaskPriority, TaskStatus
from app.models.task_correction import CorrectionStatus
from app.schemas.common import Page
from app.schemas.task import (
    AdminReport,
    MyReport,
    ActiveSessionResponse,
    CorrectionCreate,
    CorrectionDecision,
    CorrectionResponse,
    TaskActivityResponse,
    TaskApprove,
    TaskCommentCreate,
    TaskCommentResponse,
    TaskAttachmentCreate,
    TaskAttachmentResponse,
    TaskCancel,
    TaskCreate,
    TaskPauseInput,
    TaskResponse,
    TaskRework,
    TaskSubmit,
    TaskUpdate,
    TimerSessionResponse,
)

router = APIRouter()

StatusFilter = Annotated[
    TaskStatus | None, Query(alias="status", description="Filter by a single task status")
]


@router.post("/", response_model=TaskResponse, status_code=status.HTTP_201_CREATED,
             summary="Create and assign a task (ADMIN, MANAGER)")
def create_task(data: TaskCreate, _: ManagerDep, service: TaskServiceDep):
    return service.create(data)


@router.get("/", response_model=Page[TaskResponse],
            summary="Tasks to manage (ADMIN: whole org; MANAGER: own department)")
def list_tasks(_: ManagerDep, service: TaskServiceDep, pagination: PaginationDep, status_filter: StatusFilter = None):
    statuses = [status_filter] if status_filter else None
    items, total = service.list_for_review(pagination.offset, pagination.page_size, statuses)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/mine", response_model=Page[TaskResponse], summary="My assigned tasks")
def my_tasks(_: CurrentUserDep, service: TaskServiceDep, pagination: PaginationDep, status_filter: StatusFilter = None):
    statuses = [status_filter] if status_filter else None
    items, total = service.list_mine(pagination.offset, pagination.page_size, statuses)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/reports", response_model=AdminReport,
            summary="Task report (ADMIN: whole org; MANAGER: own department)")
def task_report(
    _: ManagerDep,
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


@router.post("/corrections", response_model=CorrectionResponse, status_code=status.HTTP_201_CREATED,
             summary="Request a correction to a closed timer session (assignee)")
def request_correction(data: CorrectionCreate, _: CurrentUserDep, service: TaskServiceDep):
    return service.request_correction(data)


@router.get("/corrections", response_model=list[CorrectionResponse],
            summary="Correction requests (ADMIN: all; MANAGER: own dept; EMPLOYEE: own)")
def list_corrections(
    _: CurrentUserDep,
    service: TaskServiceDep,
    status_filter: Annotated[CorrectionStatus | None, Query(alias="status")] = None,
):
    return service.list_corrections(status_filter)


@router.post("/corrections/{correction_id}/decision", response_model=CorrectionResponse,
             summary="Approve or reject a correction request (ADMIN, MANAGER)")
def decide_correction(correction_id: uuid.UUID, data: CorrectionDecision, _: ManagerDep, service: TaskServiceDep):
    return service.decide_correction(correction_id, data)


@router.get("/active-session", response_model=ActiveSessionResponse, summary="My currently running timer, if any")
def active_session(_: CurrentUserDep, service: TaskServiceDep):
    return service.active_session()


@router.get("/{task_id}", response_model=TaskResponse, summary="One task (assignee or a manager/admin)")
def get_task(task_id: uuid.UUID, _: CurrentUserDep, service: TaskServiceDep):
    return service.get_one(task_id)


@router.patch("/{task_id}", response_model=TaskResponse, summary="Edit or reassign a task (ADMIN, MANAGER)")
def update_task(task_id: uuid.UUID, data: TaskUpdate, _: ManagerDep, service: TaskServiceDep):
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


@router.post("/{task_id}/review/approve", response_model=TaskResponse, summary="Approve a submitted task (ADMIN, MANAGER)")
def approve_task(task_id: uuid.UUID, data: TaskApprove, _: ManagerDep, service: TaskServiceDep):
    return service.approve(task_id, data)


@router.post("/{task_id}/review/rework", response_model=TaskResponse, summary="Send a task back for rework (ADMIN, MANAGER)")
def rework_task(task_id: uuid.UUID, data: TaskRework, _: ManagerDep, service: TaskServiceDep):
    return service.request_rework(task_id, data)


@router.post("/{task_id}/hold", response_model=TaskResponse, summary="Put a task on hold (ADMIN, MANAGER)")
def hold_task(task_id: uuid.UUID, _: ManagerDep, service: TaskServiceDep):
    return service.hold(task_id)


@router.post("/{task_id}/release-hold", response_model=TaskResponse, summary="Release a held task (ADMIN, MANAGER)")
def release_hold_task(task_id: uuid.UUID, _: ManagerDep, service: TaskServiceDep):
    return service.release_hold(task_id)


@router.post("/{task_id}/cancel", response_model=TaskResponse, summary="Cancel a task (ADMIN, MANAGER)")
def cancel_task(task_id: uuid.UUID, data: TaskCancel, _: ManagerDep, service: TaskServiceDep):
    return service.cancel(task_id, data)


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
