import base64
import re
import uuid
from datetime import timezone
from urllib.parse import urlparse
from collections.abc import Sequence
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import Row
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.task import Task, TaskStatus
from app.models.task_timer import PauseType, TaskPauseLog, TimerSession
from app.models.task_attachment import TaskAttachment
from app.models.task_activity import TaskActivityAction, TaskActivityLog
from app.models.task_correction import CorrectionStatus, TaskCorrectionRequest
from app.models.notification import Notification, NotificationEventType
from app.models.user import User
from app.repositories.task_repository import TaskRepository
from app.repositories.task_timer_repository import TaskTimerRepository
from app.repositories.task_attachment_repository import TaskAttachmentRepository
from app.repositories.task_activity_repository import TaskActivityRepository
from app.repositories.task_correction_repository import TaskCorrectionRepository
from app.repositories.notification_repository import NotificationRepository
from app.schemas.task import (
    ActivePauseInfo,
    ActiveSessionResponse,
    CorrectionCreate,
    CorrectionDecision,
    CorrectionResponse,
    TaskCommentCreate,
    TaskCommentResponse,
    TaskApprove,
    TaskCancel,
    TaskCreate,
    TaskActivityResponse,
    TaskAttachmentCreate,
    TaskAttachmentResponse,
    TaskPauseInput,
    TaskResponse,
    TaskRework,
    TaskSubmit,
    TaskUpdate,
    TimerSessionResponse,
)
from app.services.access_policy import manager_department_id

_STOPWORDS = {"and", "of", "the"}

# Statuses a submitted task can be in when it reaches review.
_REVIEWABLE = (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED)
_CLOSED = (TaskStatus.COMPLETED, TaskStatus.CANCELLED)

MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
_VIDEO_EXTS = {".mp4", ".mov", ".avi", ".mkv", ".wmv", ".flv", ".webm", ".m4v", ".3gp"}
_CONTENT_TYPES = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
    ".webp": "image/webp", ".pdf": "application/pdf", ".txt": "text/plain", ".csv": "text/csv",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}


def _extension(filename: str) -> str:
    name = filename.replace("\\", "/").rsplit("/", 1)[-1]
    return ("." + name.rsplit(".", 1)[-1].lower()) if "." in name else ""


def _basename(filename: str) -> str:
    return filename.replace("\\", "/").rsplit("/", 1)[-1][:255]


def get_department_prefix(name: str) -> str:
    """'Finance' -> 'F', 'Creative Design' -> 'CD', 'Finance & Compliance' -> 'FC' (ports HRMS)."""
    if not name:
        return "GEN"
    words = re.findall(r"[A-Za-z0-9]+", name)
    meaningful = [w for w in words if w.lower() not in _STOPWORDS] or words
    if len(meaningful) >= 2:
        return "".join(w[0].upper() for w in meaningful)
    return meaningful[0][0].upper()


class TaskService:
    """Tasks. The organization is ALWAYS the signed-in user's organization (tenant isolation)."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.repo = TaskRepository(db)
        self.timer = TaskTimerRepository(db)
        self.attachments = TaskAttachmentRepository(db)
        self.activity = TaskActivityRepository(db)
        self.corrections = TaskCorrectionRepository(db)
        self.notify_repo = NotificationRepository(db)

    # ---- access helpers -------------------------------------------------------------
    def _my_employee(self) -> Employee:
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile, so it has no tasks")
        if employee.employment_status == EmploymentStatus.INACTIVE:
            raise ForbiddenError("Inactive employees cannot work on tasks")
        return employee

    def _get_or_404(self, task_id: uuid.UUID) -> Task:
        task = self.repo.get(self.organization_id, task_id)
        if task is None:
            raise NotFoundError("Task not found")
        return task

    def _assert_can_manage(self, task: Task) -> None:
        # A manager may only touch tasks whose assignee is in their own department.
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or task.department_id != own:
                raise NotFoundError("Task not found")

    def _assert_is_assignee(self, task: Task) -> Employee:
        employee = self._my_employee()
        if task.assigned_to_employee_id != employee.id:
            raise NotFoundError("Task not found")
        return employee

    def _resolve_assignee(self, employee_id: uuid.UUID) -> Employee:
        employee = self.db.get(Employee, employee_id)
        if employee is None or employee.organization_id != self.organization_id:
            raise NotFoundError("Employee not found")
        if employee.employment_status == EmploymentStatus.INACTIVE:
            raise BusinessRuleError("Cannot assign a task to an inactive employee")
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or employee.department_id != own:
                raise ForbiddenError("A manager can only assign tasks to employees in their own department")
        return employee

    # ---- response building ----------------------------------------------------------
    @staticmethod
    def _full_name(first: str, last: str | None) -> str:
        return first if not last else f"{first} {last}"

    def _response_from_task(self, task: Task) -> TaskResponse:
        employee = self.db.get(Employee, task.assigned_to_employee_id)
        department = self.db.get(Department, task.department_id) if task.department_id else None
        assigner = self.db.get(User, task.assigned_by_user_id) if task.assigned_by_user_id else None
        return self._build(
            task,
            assignee_name=self._full_name(employee.first_name, employee.last_name) if employee else "",
            assignee_code=employee.employee_code if employee else "",
            department_name=department.name if department else None,
            assigned_by_name=assigner.email if assigner else None,
        )

    def _response_from_row(self, row: Row) -> TaskResponse:
        task, first, last, code, dept_name, assigner_email = row
        return self._build(
            task,
            assignee_name=self._full_name(first, last),
            assignee_code=code,
            department_name=dept_name,
            assigned_by_name=assigner_email,
        )

    @staticmethod
    def _build(
        task: Task, *, assignee_name: str, assignee_code: str,
        department_name: str | None, assigned_by_name: str | None,
    ) -> TaskResponse:
        return TaskResponse(
            id=task.id, task_code=task.task_code, sub_task_code=task.sub_task_code,
            department_id=task.department_id, department_name=department_name,
            project_name=task.project_name, task_name=task.task_name, task_details=task.task_details,
            assigned_to_employee_id=task.assigned_to_employee_id, assignee_name=assignee_name,
            assignee_code=assignee_code, assigned_by_user_id=task.assigned_by_user_id,
            assigned_by_name=assigned_by_name, priority=task.priority,
            start_date=task.start_date, assigned_date=task.assigned_date, due_date=task.due_date,
            due_time=task.due_time,
            allotted_time=float(task.allotted_time) if task.allotted_time is not None else None,
            status=task.status, status_before_hold=task.status_before_hold,
            total_time_taken=float(task.total_time_taken),
            remaining_or_over_time=float(task.remaining_or_over_time),
            task_sheet_link=task.task_sheet_link, employee_remarks=task.employee_remarks,
            submitted_date=task.submitted_date, quality_of_task=task.quality_of_task, rating=task.rating,
            admin_remarks=task.admin_remarks, reviewed_date=task.reviewed_date,
            reviewed_by_user_id=task.reviewed_by_user_id, rework_count=task.rework_count,
            cancel_reason=task.cancel_reason, created_at=task.created_at, updated_at=task.updated_at,
        )

    # ---- audit log ------------------------------------------------------------------
    def _log(self, task, action, *, from_status=None, to_status=None, note=""):
        # Explicit timestamp (not the DB's transaction-time now()) so ordering is stable even when
        # several actions share one transaction (e.g. in tests).
        self.activity.add(
            TaskActivityLog(
                organization_id=self.organization_id, task_id=task.id, actor_user_id=self.user.id,
                action=action, from_status=from_status, to_status=to_status, note=note,
                created_at=clock.utcnow(),
            )
        )

    def _assignee_user_id(self, task: Task) -> uuid.UUID | None:
        employee = self.db.get(Employee, task.assigned_to_employee_id)
        return employee.user_id if employee else None

    def _notify(self, recipient_user_id, title: str, message: str, event_type, action_url: str = "") -> None:
        if recipient_user_id is None or recipient_user_id == self.user.id:
            return
        self.notify_repo.create(
            Notification(
                organization_id=self.organization_id, recipient_user_id=recipient_user_id,
                sender_name=self.user.email, title=title, message=message,
                event_type=event_type, action_url=action_url,
            )
        )

    def list_activity(self, task_id: uuid.UUID) -> list[TaskActivityResponse]:
        task = self._get_or_404(task_id)
        self._assert_can_view(task)
        rows = self.activity.list_for_task(self.organization_id, task_id)
        return [
            TaskActivityResponse(
                id=entry.id, task_id=entry.task_id, actor_user_id=entry.actor_user_id,
                actor_name=actor_email, action=entry.action, from_status=entry.from_status,
                to_status=entry.to_status, note=entry.note, created_at=entry.created_at,
            )
            for entry, actor_email in rows
        ]

    # ---- admin / manager: create + edit ---------------------------------------------
    def create(self, data: TaskCreate) -> TaskResponse:
        employee = self._resolve_assignee(data.assigned_to_employee_id)
        department = self.db.get(Department, employee.department_id) if employee.department_id else None
        sub_code = (
            self.repo.next_sub_task_code(self.organization_id, get_department_prefix(department.name))
            if department else None
        )
        task = Task(
            organization_id=self.organization_id,
            task_code=self.repo.next_task_code(self.organization_id),
            sub_task_code=sub_code,
            department_id=employee.department_id,
            project_name=data.project_name,
            task_name=data.task_name,
            task_details=data.task_details,
            assigned_to_employee_id=employee.id,
            assigned_by_user_id=self.user.id,
            created_by_user_id=self.user.id,
            priority=data.priority,
            start_date=data.start_date,
            assigned_date=clock.utcnow().date(),
            due_date=data.due_date,
            due_time=data.due_time,
            allotted_time=Decimal(str(data.allotted_time)) if data.allotted_time is not None else None,
            status=TaskStatus.NOT_STARTED,
        )
        self.repo.add(task)
        self._log(task, TaskActivityAction.CREATED, to_status=task.status, note=f"Assigned to {employee.employee_code}")
        self._notify(employee.user_id, "New task assigned", f"You were assigned '{task.task_name}'.", NotificationEventType.TASK_ASSIGNED, "/me/tasks")
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def update(self, task_id: uuid.UUID, data: TaskUpdate) -> TaskResponse:
        task = self._get_or_404(task_id)
        self._assert_can_manage(task)
        if task.status in _CLOSED:
            raise ConflictError("A completed or cancelled task cannot be edited")

        if data.assigned_to_employee_id is not None and data.assigned_to_employee_id != task.assigned_to_employee_id:
            employee = self._resolve_assignee(data.assigned_to_employee_id)
            task.assigned_to_employee_id = employee.id
            task.department_id = employee.department_id
            department = self.db.get(Department, employee.department_id) if employee.department_id else None
            task.sub_task_code = (
                self.repo.next_sub_task_code(self.organization_id, get_department_prefix(department.name))
                if department else None
            )

        for field in ("task_name", "project_name", "task_details", "priority", "start_date", "due_date", "due_time"):
            value = getattr(data, field)
            if value is not None:
                setattr(task, field, value)
        if data.allotted_time is not None:
            task.allotted_time = Decimal(str(data.allotted_time))

        self._log(task, TaskActivityAction.EDITED)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    # ---- listing --------------------------------------------------------------------
    def list_for_review(
        self, offset: int, limit: int, statuses: Sequence[TaskStatus] | None = None
    ) -> tuple[list[TaskResponse], int]:
        department_id: uuid.UUID | None = None
        if self.user.role == UserRole.MANAGER:
            department_id = manager_department_id(self.user)
            if department_id is None:
                return [], 0
        rows, total = self.repo.list(
            self.organization_id, department_id=department_id, statuses=statuses, offset=offset, limit=limit
        )
        return [self._response_from_row(r) for r in rows], total

    def list_project(
        self,
        department_id: uuid.UUID | None,
        project_name: str,
        statuses: Sequence[TaskStatus] | None = None,
        offset: int = 0,
        limit: int = 200,
    ) -> tuple[list[TaskResponse], int]:
        """One project's tasks for the board. Role-scoped like the task list: ADMIN/SUPER_ADMIN
        see any department; a MANAGER only their own (any other department -> empty)."""
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or department_id != own:
                return [], 0
        rows, total = self.repo.list_project(
            self.organization_id,
            department_id=department_id,
            project_name=project_name,
            statuses=statuses,
            offset=offset,
            limit=limit,
        )
        return [self._response_from_row(r) for r in rows], total

    def list_department(
        self,
        department_id: uuid.UUID | None,
        statuses: Sequence[TaskStatus] | None = None,
        offset: int = 0,
        limit: int = 200,
    ) -> tuple[list[TaskResponse], int]:
        """All of a department's tasks (Trello view). Role-scoped: ADMIN/SUPER_ADMIN any
        department; MANAGER only their own (else empty)."""
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or department_id != own:
                return [], 0
        rows, total = self.repo.list_department(
            self.organization_id, department_id=department_id, statuses=statuses, offset=offset, limit=limit
        )
        return [self._response_from_row(r) for r in rows], total

    def list_mine(
        self, offset: int, limit: int, statuses: Sequence[TaskStatus] | None = None
    ) -> tuple[list[TaskResponse], int]:
        employee = self._my_employee()
        rows, total = self.repo.list(
            self.organization_id, assigned_to_employee_id=employee.id, statuses=statuses, offset=offset, limit=limit
        )
        return [self._response_from_row(r) for r in rows], total

    def _assert_can_view(self, task: Task) -> None:
        if self.user.role in (UserRole.SUPER_ADMIN, UserRole.ADMIN):
            return
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or task.department_id != own:
                raise NotFoundError("Task not found")
            return
        employee = self.user.employee
        if employee is None or task.assigned_to_employee_id != employee.id:
            raise NotFoundError("Task not found")

    def get_one(self, task_id: uuid.UUID) -> TaskResponse:
        task = self._get_or_404(task_id)
        self._assert_can_view(task)
        return self._response_from_task(task)

    # ---- employee: work the task ----------------------------------------------------
    def start(self, task_id: uuid.UUID) -> TaskResponse:
        task = self._get_or_404(task_id)
        employee = self._assert_is_assignee(task)
        if task.status not in (TaskStatus.NOT_STARTED, TaskStatus.REWORK_NEEDED):
            raise BusinessRuleError("Only a not-started or rework task can be started")
        previous = task.status
        self._open_timer(task, employee, is_rework=task.status == TaskStatus.REWORK_NEEDED)
        task.status = TaskStatus.IN_PROGRESS
        self._log(task, TaskActivityAction.STARTED, from_status=previous, to_status=task.status)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def submit(self, task_id: uuid.UUID, data: TaskSubmit) -> TaskResponse:
        task = self._get_or_404(task_id)
        self._assert_is_assignee(task)
        if task.status != TaskStatus.IN_PROGRESS:
            raise BusinessRuleError("Only an in-progress task can be submitted")
        link = (data.task_sheet_link or "").strip()
        remarks = (data.employee_remarks or "").strip()
        if link:
            parsed = urlparse(link)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                raise BusinessRuleError("Enter a valid link starting with http:// or https://")
        if not link and not remarks and not self.attachments.exists_for_task(self.organization_id, task.id):
            raise BusinessRuleError("Add a work link, remarks, or an attachment before submitting")
        now = clock.utcnow()
        session = self.timer.open_session_for_task(self.organization_id, task.id)
        if session is not None:
            self.timer.close_session(session, now)
        self.timer.close_open_pauses_for_task(self.organization_id, task.id, now)
        task.task_sheet_link = link
        task.employee_remarks = remarks
        task.submitted_date = now
        task.status = TaskStatus.RESUBMITTED if task.rework_count > 0 else TaskStatus.SUBMITTED
        self._log(task, TaskActivityAction.SUBMITTED, from_status=TaskStatus.IN_PROGRESS, to_status=task.status)
        self._notify(task.assigned_by_user_id, "Task submitted", f"'{task.task_name}' was submitted for review.", NotificationEventType.TASK_SUBMITTED, "/tasks")
        self._recalc(task)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    # ---- timer: pause / resume / totals ---------------------------------------------
    def _open_timer(self, task: Task, employee: Employee, *, is_rework: bool) -> None:
        now = clock.utcnow()
        other = self.timer.open_session_for_employee(
            self.organization_id, employee.id, exclude_task_id=task.id
        )
        if other is not None:
            raise ConflictError("You already have a timer running on another task. Pause or submit it first.")
        # Clean up any orphaned open session / pause on this task before opening a new one.
        self.timer.close_open_sessions_for_task(self.organization_id, task.id, now)
        self.timer.close_open_pauses_for_task(self.organization_id, task.id, now)
        self.timer.add(
            TimerSession(
                organization_id=self.organization_id, task_id=task.id,
                employee_id=employee.id, start_time=now, is_rework_session=is_rework,
            )
        )

    def _recalc(self, task: Task) -> None:
        seconds = self.timer.sum_closed_seconds(self.organization_id, task.id)
        hours = (Decimal(seconds) / Decimal(3600)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        task.total_time_taken = hours
        task.remaining_or_over_time = (
            (task.allotted_time - hours) if task.allotted_time is not None else Decimal("0")
        )

    @staticmethod
    def _derive_break(data: TaskPauseInput) -> tuple[str, int | None]:
        reason = (data.reason or "").strip()
        minutes = data.break_duration_minutes
        if not reason:
            if data.break_option == "15_mins" or minutes == 15:
                reason, minutes = "15 Mins Refreshment Break", 15
            elif data.break_option == "30_mins" or minutes == 30:
                reason, minutes = "30 Mins Lunch Break", 30
            else:
                reason = "Break" if data.pause_type == PauseType.BREAK else "Paused"
        return reason, minutes

    def pause(self, task_id: uuid.UUID, data: TaskPauseInput) -> TaskResponse:
        task = self._get_or_404(task_id)
        employee = self._assert_is_assignee(task)
        if task.status != TaskStatus.IN_PROGRESS:
            raise BusinessRuleError("Only an in-progress task can be paused")
        now = clock.utcnow()
        session = self.timer.open_session_for_task(self.organization_id, task.id)
        if session is not None:
            self.timer.close_session(session, now)
        self.timer.close_open_pauses_for_task(self.organization_id, task.id, now)
        reason, minutes = self._derive_break(data)
        self.timer.add(
            TaskPauseLog(
                organization_id=self.organization_id, task_id=task.id, employee_id=employee.id,
                pause_type=data.pause_type, break_option=data.break_option,
                break_duration_minutes=minutes, reason=reason, start_time=now,
            )
        )
        task.status = TaskStatus.PAUSED
        self._log(task, TaskActivityAction.PAUSED, from_status=TaskStatus.IN_PROGRESS, to_status=task.status, note=reason)
        self._recalc(task)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def resume(self, task_id: uuid.UUID) -> TaskResponse:
        task = self._get_or_404(task_id)
        employee = self._assert_is_assignee(task)
        if task.status not in (TaskStatus.PAUSED, TaskStatus.REWORK_NEEDED, TaskStatus.IN_PROGRESS):
            raise BusinessRuleError("Only a paused or rework task can be resumed")
        if task.status == TaskStatus.IN_PROGRESS and self.timer.open_session_for_task(self.organization_id, task.id):
            raise ConflictError("This task's timer is already running")
        previous = task.status
        self._open_timer(task, employee, is_rework=task.status == TaskStatus.REWORK_NEEDED)
        task.status = TaskStatus.IN_PROGRESS
        self._log(task, TaskActivityAction.RESUMED, from_status=previous, to_status=task.status)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def active_session(self) -> ActiveSessionResponse:
        employee = self._my_employee()
        session = self.timer.open_session_for_employee(self.organization_id, employee.id)
        if session is not None:
            task = self.repo.get(self.organization_id, session.task_id)
            return ActiveSessionResponse(
                active=True,
                task_id=session.task_id,
                task_code=task.task_code if task else None,
                task_name=task.task_name if task else None,
                session=TimerSessionResponse.model_validate(session),
            )
        # No running timer: the employee may still have a task on break / paused (an open pause).
        pause = self.timer.open_pause_for_employee(self.organization_id, employee.id)
        if pause is not None:
            task = self.repo.get(self.organization_id, pause.task_id)
            return ActiveSessionResponse(
                active=False,
                active_pause=ActivePauseInfo(
                    task_id=pause.task_id,
                    task_code=task.task_code if task else None,
                    task_name=task.task_name if task else None,
                    pause_type=pause.pause_type,
                    break_option=pause.break_option,
                    break_duration_minutes=pause.break_duration_minutes,
                    reason=pause.reason,
                    start_time=pause.start_time,
                ),
            )
        return ActiveSessionResponse(active=False)

    def list_sessions(self, task_id: uuid.UUID) -> list[TimerSessionResponse]:
        self.get_one(task_id)  # same access check as viewing the task
        sessions = self.timer.sessions_for_task(self.organization_id, task_id)
        return [TimerSessionResponse.model_validate(s) for s in sessions]

    # ---- admin / manager: review ----------------------------------------------------
    def approve(self, task_id: uuid.UUID, data: TaskApprove) -> TaskResponse:
        task = self._get_or_404(task_id)
        self._assert_can_manage(task)
        if task.status not in _REVIEWABLE:
            raise ConflictError("Only a submitted task can be approved")
        previous = task.status
        task.status = TaskStatus.COMPLETED
        task.quality_of_task = data.quality_of_task
        task.rating = data.rating
        task.admin_remarks = data.admin_remarks or ""
        task.reviewed_date = clock.utcnow()
        task.reviewed_by_user_id = self.user.id
        self._log(task, TaskActivityAction.APPROVED, from_status=previous, to_status=task.status,
                  note=f"Quality {data.quality_of_task}" + (f", {data.rating}/5" if data.rating else ""))
        self._notify(self._assignee_user_id(task), "Task approved", f"Your task '{task.task_name}' was approved.", NotificationEventType.TASK_APPROVED, "/me/tasks")
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def request_rework(self, task_id: uuid.UUID, data: TaskRework) -> TaskResponse:
        task = self._get_or_404(task_id)
        self._assert_can_manage(task)
        if task.status not in _REVIEWABLE:
            raise ConflictError("Only a submitted task can be sent for rework")
        previous = task.status
        task.status = TaskStatus.REWORK_NEEDED
        task.rework_count += 1
        task.admin_remarks = data.admin_remarks or ""
        task.reviewed_date = clock.utcnow()
        task.reviewed_by_user_id = self.user.id
        self._log(task, TaskActivityAction.REWORK_REQUESTED, from_status=previous, to_status=task.status,
                  note=data.admin_remarks or "")
        self._notify(self._assignee_user_id(task), "Rework needed", f"Your task '{task.task_name}' needs rework.", NotificationEventType.TASK_REWORK, "/me/tasks")
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    # ---- admin / manager: hold / cancel ---------------------------------------------
    def hold(self, task_id: uuid.UUID) -> TaskResponse:
        task = self._get_or_404(task_id)
        self._assert_can_manage(task)
        if task.status in (*_CLOSED, TaskStatus.ON_HOLD):
            raise ConflictError("This task cannot be put on hold")
        previous = task.status
        task.status_before_hold = task.status
        task.status = TaskStatus.ON_HOLD
        self._log(task, TaskActivityAction.HOLD, from_status=previous, to_status=task.status)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def release_hold(self, task_id: uuid.UUID) -> TaskResponse:
        task = self._get_or_404(task_id)
        self._assert_can_manage(task)
        if task.status != TaskStatus.ON_HOLD:
            raise ConflictError("This task is not on hold")
        restored = task.status_before_hold or TaskStatus.NOT_STARTED
        task.status = restored
        task.status_before_hold = None
        self._log(task, TaskActivityAction.RELEASED_HOLD, from_status=TaskStatus.ON_HOLD, to_status=restored)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def cancel(self, task_id: uuid.UUID, data: TaskCancel) -> TaskResponse:
        task = self._get_or_404(task_id)
        self._assert_can_manage(task)
        if task.status in _CLOSED:
            raise ConflictError("This task is already completed or cancelled")
        previous = task.status
        task.status = TaskStatus.CANCELLED
        task.cancel_reason = data.cancel_reason or ""
        self._log(task, TaskActivityAction.CANCELLED, from_status=previous, to_status=task.status,
                  note=data.cancel_reason or "")
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def delete(self, task_id: uuid.UUID) -> None:
        """Permanently remove a task. Only allowed before any time was logged on it, so timesheets and
        reports never lose history; a task with logged time must be cancelled instead."""
        task = self._get_or_404(task_id)
        self._assert_can_manage(task)
        has_time = self.db.query(TimerSession.id).filter(
            TimerSession.organization_id == self.organization_id, TimerSession.task_id == task.id
        ).first()
        if has_time is not None:
            raise ConflictError("Time has already been logged on this task. Cancel it instead of deleting it.")
        self.db.delete(task)
        self.db.commit()

    # ---- attachments (stored as bytes in Postgres) ----------------------------------
    def _attachment_response(self, att: TaskAttachment) -> TaskAttachmentResponse:
        uploader = self.db.get(User, att.uploaded_by_user_id) if att.uploaded_by_user_id else None
        return TaskAttachmentResponse(
            id=att.id, task_id=att.task_id, filename=att.filename, content_type=att.content_type,
            size_bytes=att.size_bytes, uploaded_by_user_id=att.uploaded_by_user_id,
            uploaded_by_name=uploader.email if uploader else None,
            is_creation_attachment=att.is_creation_attachment, created_at=att.created_at,
        )

    def add_attachment(self, task_id: uuid.UUID, data: TaskAttachmentCreate) -> TaskAttachmentResponse:
        task = self._get_or_404(task_id)
        self._assert_can_view(task)  # anyone who can see the task (assignee or a manager/admin) may attach
        try:
            raw = base64.b64decode(data.content_base64, validate=True)
        except (ValueError, TypeError):  # binascii.Error is a ValueError subclass
            raise BusinessRuleError("The file could not be decoded") from None
        if not raw:
            raise BusinessRuleError("The file is empty")
        if len(raw) > MAX_ATTACHMENT_BYTES:
            raise BusinessRuleError("Attachments must be 10 MB or smaller")
        ext = _extension(data.filename)
        content_type = (data.content_type or "").strip().lower()
        if ext in _VIDEO_EXTS or content_type.startswith("video/"):
            raise BusinessRuleError("Videos are not allowed. Attach images, PDF, Office documents or text files.")
        attachment = TaskAttachment(
            organization_id=self.organization_id, task_id=task.id, filename=_basename(data.filename),
            content_type=content_type or _CONTENT_TYPES.get(ext, "application/octet-stream"),
            size_bytes=len(raw), data=raw, uploaded_by_user_id=self.user.id,
            is_creation_attachment=data.is_creation_attachment,
        )
        self.attachments.add(attachment)
        self._log(task, TaskActivityAction.ATTACHMENT_ADDED, note=attachment.filename)
        self.db.commit()
        self.db.refresh(attachment)
        return self._attachment_response(attachment)

    def list_attachments(self, task_id: uuid.UUID) -> list[TaskAttachmentResponse]:
        task = self._get_or_404(task_id)
        self._assert_can_view(task)
        return [self._attachment_response(a) for a in self.attachments.list_for_task(self.organization_id, task_id)]

    def get_attachment_for_download(self, task_id: uuid.UUID, attachment_id: uuid.UUID) -> TaskAttachment:
        task = self._get_or_404(task_id)
        self._assert_can_view(task)
        att = self.attachments.get_with_data(self.organization_id, attachment_id)
        if att is None or att.task_id != task_id:
            raise NotFoundError("Attachment not found")
        return att

    def delete_attachment(self, task_id: uuid.UUID, attachment_id: uuid.UUID) -> None:
        task = self._get_or_404(task_id)
        self._assert_can_view(task)
        att = self.attachments.get(self.organization_id, attachment_id)
        if att is None or att.task_id != task_id:
            raise NotFoundError("Attachment not found")
        # Managers/admins may remove any attachment; an employee may remove only their own uploads.
        if self.user.role not in (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER):
            if att.uploaded_by_user_id != self.user.id:
                raise NotFoundError("Attachment not found")
        self._log(task, TaskActivityAction.ATTACHMENT_REMOVED, note=att.filename)
        self.attachments.delete(att)
        self.db.commit()

    # ---- time corrections -----------------------------------------------------------
    def _correction_from_row(self, row) -> CorrectionResponse:
        c, first, last, code, task_code, sub = row
        return CorrectionResponse(
            id=c.id, session_id=c.session_id, task_id=c.task_id, task_code=sub or task_code,
            requested_by_employee_id=c.requested_by_employee_id,
            requested_by_name=self._full_name(first, last), requested_by_code=code,
            reason=c.reason, original_end_time=c.original_end_time, requested_end_time=c.requested_end_time,
            status=c.status, admin_notes=c.admin_notes, decided_by_user_id=c.decided_by_user_id,
            decided_at=c.decided_at, created_at=c.created_at,
        )

    def _correction_response(self, correction_id: uuid.UUID) -> CorrectionResponse:
        return self._correction_from_row(self.corrections.get_row(self.organization_id, correction_id))

    def request_correction(self, data: CorrectionCreate) -> CorrectionResponse:
        employee = self._my_employee()
        session = self.timer.get_session(self.organization_id, data.session_id)
        if session is None or session.employee_id != employee.id:
            raise NotFoundError("Session not found")
        if session.end_time is None:
            raise BusinessRuleError("Only a finished timer session can be corrected")
        requested_end = data.requested_end_time
        if requested_end.tzinfo is None:
            requested_end = requested_end.replace(tzinfo=timezone.utc)
        if requested_end <= session.start_time:
            raise BusinessRuleError("The corrected end time must be after the session start")
        if self.corrections.pending_exists_for_session(self.organization_id, session.id):
            raise ConflictError("A correction request is already pending for this session")
        correction = TaskCorrectionRequest(
            organization_id=self.organization_id, session_id=session.id, task_id=session.task_id,
            requested_by_employee_id=employee.id, reason=data.reason,
            original_end_time=session.end_time, requested_end_time=requested_end,
            status=CorrectionStatus.PENDING,
        )
        self.corrections.add(correction)
        task = self.repo.get(self.organization_id, session.task_id)
        if task is not None:
            self._log(task, TaskActivityAction.CORRECTION_REQUESTED, note=data.reason)
            self._notify(task.assigned_by_user_id, "Correction requested",
                         f"A time correction was requested on '{task.task_name}'.",
                         NotificationEventType.CORRECTION_REQUESTED, "/corrections")
        self.db.commit()
        return self._correction_response(correction.id)

    def list_corrections(self, status: CorrectionStatus | None = None) -> list[CorrectionResponse]:
        if self.user.role in (UserRole.SUPER_ADMIN, UserRole.ADMIN):
            rows = self.corrections.list(self.organization_id, status=status)
        elif self.user.role == UserRole.MANAGER:
            dept = manager_department_id(self.user)
            if dept is None:
                return []
            rows = self.corrections.list(self.organization_id, status=status, department_id=dept)
        else:
            employee = self.user.employee
            if employee is None:
                return []
            rows = self.corrections.list(self.organization_id, status=status, requested_by_employee_id=employee.id)
        return [self._correction_from_row(r) for r in rows]

    def decide_correction(self, correction_id: uuid.UUID, data: CorrectionDecision) -> CorrectionResponse:
        correction = self.corrections.get(self.organization_id, correction_id)
        if correction is None:
            raise NotFoundError("Correction request not found")
        task = self.repo.get(self.organization_id, correction.task_id)
        if task is None:
            raise NotFoundError("Correction request not found")
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or task.department_id != own:
                raise NotFoundError("Correction request not found")
        if correction.status != CorrectionStatus.PENDING:
            raise ConflictError("This correction request has already been decided")

        if data.decision == "APPROVE":
            session = self.timer.get_session(self.organization_id, correction.session_id)
            if session is not None and session.end_time is not None:
                session.end_time = correction.requested_end_time
                session.duration_seconds = int((session.end_time - session.start_time).total_seconds())
                self.db.flush()
                self._recalc(task)
            correction.status = CorrectionStatus.APPROVED
        else:
            correction.status = CorrectionStatus.REJECTED
        correction.admin_notes = data.admin_notes or ""
        correction.decided_by_user_id = self.user.id
        correction.decided_at = clock.utcnow()
        self._log(task, TaskActivityAction.CORRECTION_DECIDED, note=str(correction.status))
        requester = self.db.get(Employee, correction.requested_by_employee_id)
        self._notify(requester.user_id if requester else None, "Correction decided",
                     f"Your time correction was {correction.status}.",
                     NotificationEventType.CORRECTION_DECIDED, "/me/tasks")
        self.db.commit()
        return self._correction_response(correction.id)

    # ---- comments (stored as COMMENT activity entries, like HRMS) --------------------
    def _comment_response(self, entry: TaskActivityLog) -> TaskCommentResponse:
        actor = self.db.get(User, entry.actor_user_id) if entry.actor_user_id else None
        return TaskCommentResponse(
            id=entry.id, actor_user_id=entry.actor_user_id,
            actor_name=actor.email if actor else None, text=entry.note, created_at=entry.created_at,
        )

    def add_comment(self, task_id: uuid.UUID, data: TaskCommentCreate) -> TaskCommentResponse:
        task = self._get_or_404(task_id)
        self._assert_can_view(task)
        text = data.text.strip()
        if not text:
            raise BusinessRuleError("A comment cannot be empty")
        entry = TaskActivityLog(
            organization_id=self.organization_id, task_id=task.id, actor_user_id=self.user.id,
            action=TaskActivityAction.COMMENT, note=text, created_at=clock.utcnow(),
        )
        self.activity.add(entry)
        assignee_uid = self._assignee_user_id(task)
        recipient = task.assigned_by_user_id if self.user.id == assignee_uid else assignee_uid
        self._notify(recipient, "New comment", f"New comment on '{task.task_name}': {text[:120]}",
                     NotificationEventType.COMMENT, "/me/tasks" if recipient == assignee_uid else "/tasks")
        self.db.commit()
        self.db.refresh(entry)
        return self._comment_response(entry)

    def list_comments(self, task_id: uuid.UUID) -> list[TaskCommentResponse]:
        task = self._get_or_404(task_id)
        self._assert_can_view(task)
        return [
            TaskCommentResponse(
                id=entry.id, actor_user_id=entry.actor_user_id, actor_name=email,
                text=entry.note, created_at=entry.created_at,
            )
            for entry, email in self.activity.list_comments(self.organization_id, task_id)
        ]
