import base64
import re
import uuid
from datetime import date, timedelta, timezone
from urllib.parse import urlparse
from collections.abc import Sequence
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import Row, false, func, or_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.task import RecurringTaskDefinition, Task, TaskStatus
from app.models.task_timer import PauseType, TaskPauseLog, TimerSession
from app.models.task_attachment import TaskAttachment
from app.models.task_activity import TaskActivityAction, TaskActivityLog
from app.models.task_correction import CorrectionStatus, TaskCorrectionRequest
from app.models.notification import Notification, NotificationEventType
from app.models.user import User
from app.repositories.attendance_repository import AttendanceRepository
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
    DepartmentTaskDecision,
    TaskCancel,
    TaskCreate,
    TaskActivityResponse,
    TaskAuditHistoryResponse,
    TaskAttachmentCreate,
    TaskAttachmentResponse,
    TaskPauseInput,
    TaskResponse,
    TaskReporterOption,
    RecurringTaskCreate,
    RecurringTaskResponse,
    TaskRework,
    TaskSubmit,
    TaskUpdate,
    TimerSessionResponse,
)
from app.services import attendance_rules as rules_lib
from app.services.access_policy import manager_department_id

_STOPWORDS = {"and", "of", "the"}

# Statuses a submitted task can be in when it reaches review.
_REVIEWABLE = (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED)
_CLOSED = (TaskStatus.COMPLETED, TaskStatus.CANCELLED)
# Outcomes of a review: the person doing the task can never set these on it.
_REVIEW_OUTCOMES = (TaskStatus.COMPLETED, TaskStatus.REWORK_NEEDED)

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
        if self.user.role == UserRole.EMPLOYEE:
            if task.created_by_user_id != self.user.id:
                raise NotFoundError("Task not found")
            return
        if self.user.role == UserRole.TEAM_LEAD:
            own_department = self.user.employee.department_id if self.user.employee else None
            if (
                task.department_request_status in {"approved", "rejected"}
                and task.created_by_user_id == self.user.id
                and task.department_id != own_department
            ):
                raise NotFoundError("Task not found")
            if task.created_by_user_id == self.user.id or (own_department is not None and task.department_id == own_department):
                return
            if task.assigned_to_employee_id is None and task.assigned_by_user_id == self.user.id:
                return
            employee = self.db.get(Employee, task.assigned_to_employee_id)
            if employee is None or (
                employee.reports_to_user_id != self.user.id
                and not (employee.user_id == self.user.id and task.created_by_user_id == self.user.id)
            ):
                raise NotFoundError("Task not found")
            return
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
        elif self.user.role == UserRole.EMPLOYEE:
            own = self._my_employee()
            if employee.id != own.id:
                raise ForbiddenError("Employees can only assign tasks to themselves")
        return employee

    def _resolve_reporter(self, reporter_id: uuid.UUID | None) -> User | None:
        if reporter_id is None:
            return None
        reporter = self.db.get(User, reporter_id)
        if reporter is None or reporter.organization_id != self.organization_id or not reporter.is_active:
            raise NotFoundError("Reporter not found")
        return reporter

    def reporter_options(self, department_id: uuid.UUID | None = None) -> list[TaskReporterOption]:
        """All active admins plus only the team leads for the task's department."""
        if self.user.role == UserRole.MANAGER:
            department_id = manager_department_id(self.user)
        elif self.user.role == UserRole.TEAM_LEAD:
            department_id = department_id or (self.user.employee.department_id if self.user.employee else None)
            department = self.db.get(Department, department_id) if department_id else None
            if department_id and (department is None or department.organization_id != self.organization_id):
                raise NotFoundError("Department not found")
        elif self.user.role == UserRole.EMPLOYEE:
            department_id = self.user.employee.department_id if self.user.employee else None
        elif department_id is not None:
            department = self.db.get(Department, department_id)
            if department is None or department.organization_id != self.organization_id:
                raise NotFoundError("Department not found")

        users = self.db.scalars(select(User).where(
            User.organization_id == self.organization_id,
            User.is_active.is_(True),
            User.role.in_((UserRole.ADMIN, UserRole.SUPER_ADMIN)),
        )).all()
        options = [TaskReporterOption(
            user_id=user.id, name=user.full_name or user.email, role=user.role,
        ) for user in users]

        if department_id is not None:
            lead_rows = self.db.execute(
                select(User, Employee, Department.name)
                .join(Employee, Employee.user_id == User.id)
                .outerjoin(Department, Department.id == Employee.department_id)
                .where(
                    User.organization_id == self.organization_id,
                    User.is_active.is_(True),
                    User.role == UserRole.TEAM_LEAD,
                    Employee.organization_id == self.organization_id,
                    Employee.department_id == department_id,
                    Employee.employment_status == EmploymentStatus.ACTIVE,
                )
            ).all()
            options.extend(TaskReporterOption(
                user_id=user.id,
                name=f"{employee.first_name} {employee.last_name or ''}".strip() or user.full_name or user.email,
                role=user.role,
                department_name=department_name,
                team_lead_order=employee.team_lead_order,
            ) for user, employee, department_name in lead_rows)

        return sorted(options, key=lambda option: (
            option.role == UserRole.TEAM_LEAD,
            option.team_lead_order if option.team_lead_order is not None else 10_000,
            option.name.casefold(),
        ))

    # ---- response building ----------------------------------------------------------
    @staticmethod
    def _full_name(first: str, last: str | None) -> str:
        return first if not last else f"{first} {last}"

    @staticmethod
    def _user_display(user: User | None) -> str | None:
        if user is None:
            return None
        return user.full_name or user.email

    def _attachment_responses(
        self, atts: Sequence[TaskAttachment], users_by_id: dict[uuid.UUID, User]
    ) -> list[TaskAttachmentResponse]:
        return [
            TaskAttachmentResponse(
                id=att.id, task_id=att.task_id, filename=att.filename, content_type=att.content_type,
                size_bytes=att.size_bytes, uploaded_by_user_id=att.uploaded_by_user_id,
                uploaded_by_name=users_by_id[att.uploaded_by_user_id].email
                if att.uploaded_by_user_id and att.uploaded_by_user_id in users_by_id
                else None,
                is_creation_attachment=att.is_creation_attachment, created_at=att.created_at,
            )
            for att in atts
        ]

    def _response_from_task(self, task: Task) -> TaskResponse:
        employee = self.db.get(Employee, task.assigned_to_employee_id) if task.assigned_to_employee_id else None
        department = self.db.get(Department, task.department_id) if task.department_id else None
        assigner = self.db.get(User, task.assigned_by_user_id) if task.assigned_by_user_id else None
        atts = self.attachments.list_for_task(self.organization_id, task.id)
        user_ids = {
            uid for uid in (
                task.reporter_user_id, task.created_by_user_id, task.reviewed_by_user_id,
                *(a.uploaded_by_user_id for a in atts),
            ) if uid is not None
        }
        users_by_id = (
            {u.id: u for u in self.db.scalars(select(User).where(User.id.in_(list(user_ids)))).all()}
            if user_ids else {}
        )
        return self._build(
            task,
            assignee_name=self._full_name(employee.first_name, employee.last_name) if employee else "",
            assignee_code=employee.employee_code if employee else "",
            department_name=department.name if department else None,
            assigned_by_name=assigner.email if assigner else None,
            reporter_name=self._user_display(users_by_id.get(task.reporter_user_id)) if task.reporter_user_id else None,
            created_by_name=self._user_display(users_by_id.get(task.created_by_user_id)) if task.created_by_user_id else None,
            approved_by_name=self._user_display(users_by_id.get(task.reviewed_by_user_id)) if task.reviewed_by_user_id else None,
            attachments=self._attachment_responses(atts, users_by_id),
        )

    def _responses_from_rows(self, rows: Sequence[Row]) -> list[TaskResponse]:
        if not rows:
            return []
        task_ids = [row[0].id for row in rows]
        atts_by_task = self.attachments.list_for_tasks(self.organization_id, task_ids)
        user_ids: set[uuid.UUID] = set()
        for row in rows:
            t = row[0]
            for uid in (t.reporter_user_id, t.created_by_user_id, t.reviewed_by_user_id):
                if uid is not None:
                    user_ids.add(uid)
            for att in atts_by_task.get(t.id, ()):
                if att.uploaded_by_user_id is not None:
                    user_ids.add(att.uploaded_by_user_id)
        users_by_id = (
            {u.id: u for u in self.db.scalars(select(User).where(User.id.in_(list(user_ids)))).all()}
            if user_ids else {}
        )
        result: list[TaskResponse] = []
        for row in rows:
            task, first, last, code, dept_name, assigner_email = row
            result.append(self._build(
                task,
                assignee_name=self._full_name(first, last) if first else "",
                assignee_code=code or "",
                department_name=dept_name,
                assigned_by_name=assigner_email,
                reporter_name=self._user_display(users_by_id.get(task.reporter_user_id)) if task.reporter_user_id else None,
                created_by_name=self._user_display(users_by_id.get(task.created_by_user_id)) if task.created_by_user_id else None,
                approved_by_name=self._user_display(users_by_id.get(task.reviewed_by_user_id)) if task.reviewed_by_user_id else None,
                attachments=self._attachment_responses(atts_by_task.get(task.id, ()), users_by_id),
            ))
        return result

    @staticmethod
    def _build(
        task: Task, *, assignee_name: str, assignee_code: str,
        department_name: str | None, assigned_by_name: str | None, reporter_name: str | None,
        created_by_name: str | None = None, approved_by_name: str | None = None,
        attachments: list[TaskAttachmentResponse] | None = None,
    ) -> TaskResponse:
        return TaskResponse(
            id=task.id, task_code=task.task_code, sub_task_code=task.sub_task_code,
            department_id=task.department_id, department=task.department or (department_name or ""),
            department_name=department_name,
            project_name=task.project_name, task_name=task.task_name, task_details=task.task_details,
            assigned_to_employee_id=task.assigned_to_employee_id,
            assigned_to_admin_user_id=task.assigned_to_admin_user_id,
            assignee_name=assignee_name,
            assignee_code=assignee_code, assigned_by_user_id=task.assigned_by_user_id,
            assigned_by_name=assigned_by_name,
            created_by_user_id=task.created_by_user_id, created_by_name=created_by_name,
            reporter_user_id=task.reporter_user_id,
            reporter_name=reporter_name, priority=task.priority,
            start_date=task.start_date, assigned_date=task.assigned_date, due_date=task.due_date,
            due_time=task.due_time,
            allotted_time=float(task.allotted_time) if task.allotted_time is not None else None,
            status=task.status, status_before_hold=task.status_before_hold,
            total_time_taken=float(task.total_time_taken),
            remaining_or_over_time=float(task.remaining_or_over_time),
            task_sheet_link=task.task_sheet_link, employee_remarks=task.employee_remarks,
            submitted_date=task.submitted_date, quality_of_task=task.quality_of_task, rating=task.rating,
            admin_remarks=task.admin_remarks, reviewed_date=task.reviewed_date,
            reviewed_by_user_id=task.reviewed_by_user_id, approved_by_name=approved_by_name,
            rework_count=task.rework_count,
            cancel_reason=task.cancel_reason, created_at=task.created_at, updated_at=task.updated_at,
            recurring_source_id=task.recurring_source_id, generated_for_date=task.generated_for_date,
            department_request_status=task.department_request_status,
            department_request_decided_by_user_id=task.department_request_decided_by_user_id,
            department_request_recipient_employee_id=task.department_request_recipient_employee_id,
            department_request_decided_at=task.department_request_decided_at,
            task_creation_attachments=task.task_creation_attachments or [],
            attachments=attachments or [],
            last_activity=task.last_activity,
        )

    # ---- audit log ------------------------------------------------------------------
    def _log(self, task, action, *, from_status=None, to_status=None, note=""):
        # Explicit timestamp (not the DB's transaction-time now()) so ordering is stable even when
        # several actions share one transaction (e.g. in tests).
        task.last_activity = clock.utcnow()
        self.activity.add(
            TaskActivityLog(
                organization_id=self.organization_id, task_id=task.id, actor_user_id=self.user.id,
                action=action, from_status=from_status, to_status=to_status, note=note,
                created_at=clock.utcnow(),
            )
        )

    def _assignee_user_id(self, task: Task) -> uuid.UUID | None:
        employee = self.db.get(Employee, task.assigned_to_employee_id) if task.assigned_to_employee_id else None
        return employee.user_id if employee else None

    def _tasks_url(self, user_id: uuid.UUID | None) -> str:
        """Where this person works with tasks: team leads and employees live under /me, staff under /tasks."""
        user = self.db.get(User, user_id) if user_id else None
        if user is not None and user.role == UserRole.TEAM_LEAD:
            return "/me/departments"
        if user is not None and user.role == UserRole.EMPLOYEE:
            return "/me/tasks"
        return "/tasks"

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

    def list_audit_history(
        self,
        offset: int,
        limit: int,
        *,
        action: TaskActivityAction | None = None,
        search: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
    ) -> tuple[list[TaskAuditHistoryResponse], int]:
        employee = self._my_employee()
        rows, total = self.activity.list_for_employee(
            self.organization_id,
            self.user.id,
            employee.id,
            offset=offset,
            limit=limit,
            action=action,
            search=search,
            date_from=date_from,
            date_to=date_to,
        )
        return [
            TaskAuditHistoryResponse(
                id=entry.id,
                task_id=task.id,
                task_code=task.task_code,
                sub_task_code=task.sub_task_code,
                task_name=task.task_name,
                actor_user_id=entry.actor_user_id,
                actor_name=actor_full_name or actor_email or "System",
                actor_role=actor_role,
                action=entry.action,
                from_status=entry.from_status,
                to_status=entry.to_status,
                note=entry.note,
                created_at=entry.created_at,
            )
            for entry, task, actor_email, actor_full_name, actor_role in rows
        ], total

    def list_audit_history_admin(
        self,
        offset: int,
        limit: int,
        *,
        action: TaskActivityAction | None = None,
        search: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        actor_user_id: uuid.UUID | None = None,
    ) -> tuple[list[TaskAuditHistoryResponse], int]:
        conditions = [Task.organization_id == self.organization_id]
        if self.user.role == UserRole.MANAGER:
            department_id = manager_department_id(self.user)
            conditions.append(Task.department_id == department_id if department_id else false())
        elif self.user.role == UserRole.TEAM_LEAD:
            direct_reports = select(Employee.id).where(Employee.reports_to_user_id == self.user.id)
            own_employee = self.user.employee
            conditions.append(or_(
                Task.assigned_to_employee_id.in_(direct_reports),
                Task.assigned_by_user_id == self.user.id,
                Task.created_by_user_id == self.user.id,
                Task.assigned_to_employee_id == own_employee.id if own_employee else false(),
            ))
        rows, total = self.activity.list_for_scope(
            self.organization_id,
            conditions,
            offset=offset,
            limit=limit,
            action=action,
            search=search,
            date_from=date_from,
            date_to=date_to,
            actor_user_id=actor_user_id,
        )
        return [
            TaskAuditHistoryResponse(
                id=entry.id,
                task_id=task.id,
                task_code=task.task_code,
                sub_task_code=task.sub_task_code,
                task_name=task.task_name,
                actor_user_id=entry.actor_user_id,
                actor_name=actor_full_name or actor_email or "System",
                actor_role=actor_role,
                action=entry.action,
                from_status=entry.from_status,
                to_status=entry.to_status,
                note=entry.note,
                created_at=entry.created_at,
            )
            for entry, task, actor_email, actor_full_name, actor_role in rows
        ], total

    # ---- admin / manager: create + edit ---------------------------------------------
    def create(self, data: TaskCreate) -> TaskResponse:
        employee = self._resolve_assignee(data.assigned_to_employee_id) if data.assigned_to_employee_id else None
        reporter = self._resolve_reporter(data.reporter_user_id)
        department_id = employee.department_id if employee else data.department_id or (
            manager_department_id(self.user) if self.user.role == UserRole.MANAGER
            else self.user.employee.department_id if self.user.role in (UserRole.TEAM_LEAD, UserRole.EMPLOYEE) and self.user.employee else None
        )
        department = self.db.get(Department, department_id) if department_id else None
        if department_id and (department is None or department.organization_id != self.organization_id):
            raise NotFoundError("Department not found")
        if self.user.role == UserRole.MANAGER and department_id != manager_department_id(self.user):
            raise ForbiddenError("A manager can only create tasks in their own department")
        if self.user.role == UserRole.EMPLOYEE and self.user.employee and department_id != self.user.employee.department_id:
            raise ForbiddenError("You can only create tasks in your own department")
        own_department_id = self.user.employee.department_id if self.user.employee else None
        needs_department_approval = self.user.role == UserRole.TEAM_LEAD and department_id != own_department_id
        sub_code = (
            self.repo.next_sub_task_code(self.organization_id, f"N{get_department_prefix(department.name)}")
            if department else None
        )
        task = Task(
            organization_id=self.organization_id,
            task_code=self.repo.next_task_code(self.organization_id, "NTASK"),
            sub_task_code=sub_code,
            department_id=department_id,
            department=(self.db.get(Department, department_id).name if department_id and self.db.get(Department, department_id) else ""),
            project_name=data.project_name,
            task_name=data.task_name,
            task_details=data.task_details,
            assigned_to_employee_id=employee.id if employee and not needs_department_approval else None,
            assigned_by_user_id=self.user.id,
            reporter_user_id=reporter.id if reporter else (self.user.id if "reporter_user_id" not in data.model_fields_set else None),
            created_by_user_id=self.user.id,
            priority=data.priority,
            start_date=data.start_date,
            assigned_date=clock.utcnow().date() if employee else None,
            due_date=data.due_date,
            due_time=data.due_time,
            allotted_time=Decimal(str(data.allotted_time)) if data.allotted_time is not None else None,
            status=TaskStatus.NOT_STARTED,
            department_request_status="pending" if needs_department_approval else "not_requested",
            department_request_recipient_employee_id=employee.id if needs_department_approval and employee else None,
        )
        self.repo.add(task)
        self._log(task, TaskActivityAction.CREATED, to_status=task.status,
                  note="Waiting for department lead approval" if needs_department_approval else f"Assigned to {employee.employee_code}" if employee else "Added to backlog")
        if needs_department_approval and department_id:
            recipient_leads = self.db.scalars(
                select(User).join(Employee, Employee.user_id == User.id).where(
                    User.organization_id == self.organization_id, User.is_active.is_(True),
                    User.role == UserRole.TEAM_LEAD, Employee.department_id == department_id,
                    Employee.employment_status == EmploymentStatus.ACTIVE,
                )
            ).all()
            for lead in recipient_leads:
                self._notify(lead.id, "Cross-department task approval", f"{self.user.full_name or self.user.email} requested '{task.task_name}' for your department.", NotificationEventType.TASK_ASSIGNED, "/me/departments")
        elif employee:
            self._notify(employee.user_id, "New task assigned", f"You were assigned '{task.task_name}'.", NotificationEventType.TASK_ASSIGNED, "/me/tasks")
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def list_department_requests(
        self, request_status: str, offset: int, limit: int, recurring: bool | None = None,
    ) -> tuple[list[TaskResponse], int]:
        if self.user.role != UserRole.TEAM_LEAD or self.user.employee is None or self.user.employee.department_id is None:
            raise ForbiddenError("Only a department team lead can review these requests")
        if request_status not in {"pending", "approved", "rejected"}:
            raise BusinessRuleError("Invalid department request status")
        rows, total = self.repo.list(
            self.organization_id,
            department_id=self.user.employee.department_id,
            department_request_status=request_status,
            recurring=recurring,
            offset=offset,
            limit=limit,
        )
        return self._responses_from_rows(rows), total

    def decide_department_request(self, task_id: uuid.UUID, data: DepartmentTaskDecision) -> TaskResponse:
        task = self._get_or_404(task_id)
        own_department = self.user.employee.department_id if self.user.employee else None
        if self.user.role != UserRole.TEAM_LEAD or own_department is None or task.department_id != own_department:
            raise NotFoundError("Department task request not found")
        if task.created_by_user_id == self.user.id or task.department_request_status != "pending":
            raise ConflictError("This task is not a pending request for your department")

        employee_id = data.assigned_to_employee_id or task.department_request_recipient_employee_id
        if data.decision == "APPROVE":
            if employee_id is None:
                raise BusinessRuleError("Choose an employee before approving this task")
            employee = self._resolve_assignee(employee_id)
            if employee.department_id != own_department:
                raise ForbiddenError("Requests can only be assigned to employees in your department")
            task.assigned_to_employee_id = employee.id
            task.department_request_recipient_employee_id = employee.id
            task.assigned_by_user_id = self.user.id
            task.assigned_date = clock.utcnow().date()
            task.department_request_status = "approved"
            note = f"Approved and assigned to {employee.employee_code}"
            self._notify(employee.user_id, "New task assigned", f"You were assigned '{task.task_name}'.", NotificationEventType.TASK_ASSIGNED, "/me/tasks")
        else:
            task.assigned_to_employee_id = None
            task.assigned_date = None
            task.department_request_status = "rejected"
            note = "Rejected by the receiving department lead"

        task.department_request_decided_by_user_id = self.user.id
        task.department_request_decided_at = clock.utcnow()
        self._log(task, TaskActivityAction.EDITED, note=note)
        creator = self.db.get(User, task.created_by_user_id) if task.created_by_user_id else None
        if creator:
            outcome = "approved" if data.decision == "APPROVE" else "rejected"
            self._notify(creator.id, f"Department task {outcome}", f"Your task '{task.task_name}' was {outcome} by the {task.department} department lead.", NotificationEventType.TASK_ASSIGNED, self._tasks_url(creator.id))
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def create_recurring(self, data: RecurringTaskCreate) -> RecurringTaskResponse:
        employee = self._resolve_assignee(data.assigned_to_employee_id) if data.assigned_to_employee_id else None
        weekdays = sorted(set(data.weekdays))
        if not weekdays:
            raise BusinessRuleError("Choose at least one recurring weekday")
        if data.end_date is not None and data.end_date < data.start_date:
            raise BusinessRuleError("The end date cannot be before the start date")
        department_id = employee.department_id if employee else data.department_id or (
            manager_department_id(self.user) if self.user.role == UserRole.MANAGER
            else self.user.employee.department_id if self.user.role in (UserRole.TEAM_LEAD, UserRole.EMPLOYEE) and self.user.employee else None
        )
        department = self.db.get(Department, department_id) if department_id else None
        if department_id and (department is None or department.organization_id != self.organization_id):
            raise NotFoundError("Department not found")
        if self.user.role == UserRole.MANAGER and department_id != manager_department_id(self.user):
            raise ForbiddenError("A manager can only create recurring tasks in their own department")
        if self.user.role == UserRole.EMPLOYEE and self.user.employee and department_id != self.user.employee.department_id:
            raise ForbiddenError("You can only create recurring tasks in your own department")
        reporter = self._resolve_reporter(data.reporter_user_id)
        rule = RecurringTaskDefinition(
            organization_id=self.organization_id, task_name=data.task_name, project_name=data.project_name,
            task_details=data.task_details, assigned_to_employee_id=employee.id if employee else None,
            department_id=department_id, created_by_user_id=self.user.id,
            reporter_user_id=reporter.id if reporter else (self.user.id if "reporter_user_id" not in data.model_fields_set else None),
            priority=data.priority, allotted_time=Decimal(str(data.allotted_time)) if data.allotted_time is not None else None,
            start_date=data.start_date, end_date=data.end_date, weekdays=weekdays, excluded_dates=[], is_active=True,
        )
        self.db.add(rule)
        self.db.flush()
        self._generate_recurring(rule)
        own_department_id = self.user.employee.department_id if self.user.employee else None
        if self.user.role == UserRole.TEAM_LEAD and department_id != own_department_id and department_id:
            recipient_leads = self.db.scalars(
                select(User).join(Employee, Employee.user_id == User.id).where(
                    User.organization_id == self.organization_id, User.is_active.is_(True),
                    User.role == UserRole.TEAM_LEAD, Employee.department_id == department_id,
                    Employee.employment_status == EmploymentStatus.ACTIVE,
                )
            ).all()
            for lead in recipient_leads:
                self._notify(lead.id, "Cross-department recurring task approval", f"{self.user.full_name or self.user.email} requested recurring task '{rule.task_name}' for your department.", NotificationEventType.TASK_ASSIGNED, "/me/departments")
        self.db.commit()
        self.db.refresh(rule)
        return self._recurring_response(rule)

    @staticmethod
    def _recurring_response(rule: RecurringTaskDefinition) -> RecurringTaskResponse:
        return RecurringTaskResponse(
            id=rule.id, task_name=rule.task_name, project_name=rule.project_name, task_details=rule.task_details,
            assigned_to_employee_id=rule.assigned_to_employee_id, department_id=rule.department_id,
            reporter_user_id=rule.reporter_user_id, created_by_user_id=rule.created_by_user_id, priority=rule.priority,
            allotted_time=float(rule.allotted_time) if rule.allotted_time is not None else None,
            start_date=rule.start_date, end_date=rule.end_date, weekdays=rule.weekdays or [],
            excluded_dates=rule.excluded_dates or [], is_active=rule.is_active, created_at=rule.created_at,
        )

    def list_recurring_definitions(self) -> list[RecurringTaskResponse]:
        stmt = select(RecurringTaskDefinition).where(RecurringTaskDefinition.organization_id == self.organization_id)
        if self.user.role == UserRole.TEAM_LEAD:
            own_department = self.user.employee.department_id if self.user.employee else None
            department_employee_ids = select(Employee.id).where(Employee.department_id == own_department) if own_department else select(Employee.id).where(false())
            stmt = stmt.where(or_(
                RecurringTaskDefinition.created_by_user_id == self.user.id,
                RecurringTaskDefinition.assigned_to_employee_id.in_(department_employee_ids),
                RecurringTaskDefinition.department_id == own_department if own_department else false(),
            ))
        elif self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None:
                return []
            dept_employee_ids = select(Employee.id).where(Employee.department_id == own)
            stmt = stmt.where(or_(RecurringTaskDefinition.department_id == own, RecurringTaskDefinition.assigned_to_employee_id.in_(dept_employee_ids)))
        return [self._recurring_response(rule) for rule in self.db.scalars(stmt.order_by(RecurringTaskDefinition.created_at.desc())).all()]

    def stop_recurring(self, definition_id: uuid.UUID) -> None:
        rule = self.db.scalar(select(RecurringTaskDefinition).where(
            RecurringTaskDefinition.id == definition_id, RecurringTaskDefinition.organization_id == self.organization_id
        ))
        if rule is None:
            raise NotFoundError("Recurring task not found")
        assignee = self.db.get(Employee, rule.assigned_to_employee_id) if rule.assigned_to_employee_id else None
        own_department = self.user.employee.department_id if self.user.employee else None
        if self.user.role == UserRole.TEAM_LEAD and rule.created_by_user_id != self.user.id and (assignee is None or assignee.department_id != own_department):
            raise NotFoundError("Recurring task not found")
        if self.user.role == UserRole.MANAGER and rule.department_id != manager_department_id(self.user):
            raise NotFoundError("Recurring task not found")
        rule.is_active = False
        self.db.commit()

    def _generate_recurring(self, rule: RecurringTaskDefinition) -> None:
        # One generator per organization at a time: two people opening the list together must not both
        # create the same day's task. Released when the surrounding transaction ends.
        self.db.execute(select(func.pg_advisory_xact_lock(
            func.hashtext("recurring_tasks"), func.hashtext(str(rule.organization_id)))))
        # "Today" is the organization's day, not UTC's (in India, UTC is still on yesterday until 05:30).
        rules = rules_lib.rules_from_settings(AttendanceRepository(self.db).get_settings(rule.organization_id))
        today = rules_lib.local_date(clock.utcnow(), rules)
        end = min(today, rule.end_date) if rule.end_date else today
        if not rule.is_active or rule.start_date > end:
            return
        existing = set(self.db.scalars(select(Task.generated_for_date).where(Task.recurring_source_id == rule.id)).all())
        excluded = set(rule.excluded_dates or [])
        cursor = rule.start_date
        while cursor <= end:
            if cursor.weekday() in (rule.weekdays or []) and cursor.isoformat() not in excluded and cursor not in existing:
                employee = self.db.get(Employee, rule.assigned_to_employee_id) if rule.assigned_to_employee_id else None
                department_id = employee.department_id if employee else rule.department_id
                department = self.db.get(Department, department_id) if department_id else None
                creator = self.db.get(User, rule.created_by_user_id) if rule.created_by_user_id else None
                creator_department_id = creator.employee.department_id if creator and creator.employee else None
                needs_department_approval = bool(
                    creator and creator.role == UserRole.TEAM_LEAD
                    and department_id != creator_department_id
                )
                self.db.add(Task(
                    organization_id=rule.organization_id, task_code=self.repo.next_task_code(rule.organization_id, "RTASK"),
                    sub_task_code=self.repo.next_sub_task_code(rule.organization_id, f"R{get_department_prefix(
                        department.name if department else ""
                    )}") if department else None,
                    department_id=department_id, project_name=rule.project_name,
                    department=department.name if department else "",
                    task_name=rule.task_name, task_details=rule.task_details,
                    assigned_to_employee_id=None if needs_department_approval else rule.assigned_to_employee_id,
                    assigned_by_user_id=rule.created_by_user_id, created_by_user_id=rule.created_by_user_id,
                    reporter_user_id=rule.reporter_user_id or rule.created_by_user_id,
                    priority=rule.priority, start_date=cursor, assigned_date=cursor if employee else None, due_date=cursor,
                    allotted_time=rule.allotted_time, status=TaskStatus.NOT_STARTED, recurring_source_id=rule.id,
                    generated_for_date=cursor,
                    department_request_status="pending" if needs_department_approval else "not_requested",
                    department_request_recipient_employee_id=rule.assigned_to_employee_id if needs_department_approval else None,
                ))
                self.db.flush()
            cursor += timedelta(days=1)

    def update(self, task_id: uuid.UUID, data: TaskUpdate) -> TaskResponse:
        task = self._get_or_404(task_id)
        if self.user.role == UserRole.TEAM_LEAD and task.department_request_status in {"pending", "approved", "rejected"}:
            own_department = self.user.employee.department_id if self.user.employee else None
            creator = self.db.get(User, task.created_by_user_id) if task.created_by_user_id else None
            creator_department = creator.employee.department_id if creator and creator.employee else None
            if task.department_id == own_department and creator_department != own_department:
                if task.department_request_status != "approved" or data.model_fields_set != {"assigned_to_employee_id"}:
                    raise ForbiddenError("The receiving department lead can only change the assignee of an approved external task")
        is_assignee = bool(
            self.user.employee and task.assigned_to_employee_id == self.user.employee.id
        )
        only_status = bool(data.model_fields_set) and data.model_fields_set <= {"status"}
        if not (is_assignee and only_status):
            self._assert_can_manage(task)
        if task.status in _CLOSED:
            raise ConflictError("A completed or cancelled task cannot be edited")

        if "assigned_to_employee_id" in data.model_fields_set and data.assigned_to_employee_id != task.assigned_to_employee_id:
            employee = self._resolve_assignee(data.assigned_to_employee_id) if data.assigned_to_employee_id else None
            if self.user.role == UserRole.TEAM_LEAD:
                # Other departments are reached only through the approval flow in create().
                if task.department_request_status == "pending":
                    raise ForbiddenError("This task is waiting for the other department's approval")
                if employee is not None and employee.department_id != (
                    self.user.employee.department_id if self.user.employee else None
                ):
                    raise ForbiddenError(
                        "To give work to another department, create the task for that department so its lead can approve it"
                    )
            if (
                self.user.role == UserRole.TEAM_LEAD
                and task.department_request_status == "approved"
                and employee is not None
                and employee.department_id != (self.user.employee.department_id if self.user.employee else None)
            ):
                raise ForbiddenError("An approved external task must stay assigned within your department")
            task.assigned_to_employee_id = employee.id if employee else None
            if employee:
                task.department_id = employee.department_id
            department = self.db.get(Department, task.department_id) if task.department_id else None
            task.department = department.name if department else ""
            task.sub_task_code = (
                self.repo.next_sub_task_code(self.organization_id, f"{'R' if task.recurring_source_id else 'N'}{get_department_prefix(department.name)}")
                if department else None
            )

        if "department_id" in data.model_fields_set and task.assigned_to_employee_id is None:
            department = self.db.get(Department, data.department_id) if data.department_id else None
            if data.department_id and (department is None or department.organization_id != self.organization_id):
                raise NotFoundError("Department not found")
            if self.user.role == UserRole.MANAGER and data.department_id != manager_department_id(self.user):
                raise ForbiddenError("A manager can only move tasks within their own department")
            if self.user.role == UserRole.TEAM_LEAD and self.user.employee and data.department_id != self.user.employee.department_id:
                raise ForbiddenError("A team lead can only move tasks within their own department")
            task.department_id = data.department_id
            task.department = department.name if department else ""
            task.sub_task_code = (
                self.repo.next_sub_task_code(self.organization_id, f"{'R' if task.recurring_source_id else 'N'}{get_department_prefix(department.name)}")
                if department else None
            )

        if "reporter_user_id" in data.model_fields_set:
            reporter = self._resolve_reporter(data.reporter_user_id)
            task.reporter_user_id = reporter.id if reporter else None

        for field in ("task_name", "project_name", "task_details", "priority"):
            value = getattr(data, field)
            if value is not None:
                setattr(task, field, value)
        for field in ("start_date", "due_date", "due_time"):
            if field in data.model_fields_set:
                setattr(task, field, getattr(data, field))
        if data.allotted_time is not None:
            task.allotted_time = Decimal(str(data.allotted_time))
        if data.status is not None and data.status != task.status:
            if data.status in _REVIEW_OUTCOMES and (
                self.user.role == UserRole.EMPLOYEE or (self.user.role == UserRole.TEAM_LEAD and is_assignee)
            ):
                raise ForbiddenError("Submit the task for review; only a reviewer can complete it or send it back")
            previous = task.status
            if previous in (TaskStatus.IN_PROGRESS, TaskStatus.PAUSED):
                # Leaving a worked state stops its clock, or the timer would run on and block other tasks.
                now = clock.utcnow()
                self.timer.close_open_sessions_for_task(self.organization_id, task.id, now)
                self.timer.close_open_pauses_for_task(self.organization_id, task.id, now)
                self._recalc(task)
            if data.status == TaskStatus.ON_HOLD and previous != TaskStatus.ON_HOLD:
                task.status_before_hold = previous
            task.status = data.status
            if data.status == TaskStatus.COMPLETED:
                task.reviewed_date = task.reviewed_date or clock.utcnow()
                task.reviewed_by_user_id = task.reviewed_by_user_id or self.user.id
            elif data.status == TaskStatus.REWORK_NEEDED:
                task.rework_count += 1
            self._log(task, TaskActivityAction.EDITED, from_status=previous, to_status=data.status)
        else:
            self._log(task, TaskActivityAction.EDITED)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    # ---- listing --------------------------------------------------------------------
    def list_for_review(
        self, offset: int, limit: int, statuses: Sequence[TaskStatus] | None = None, recurring: bool | None = None,
        unassigned_only: bool = False,
    ) -> tuple[list[TaskResponse], int]:
        if recurring:
            rules = self.db.scalars(select(RecurringTaskDefinition).where(
                RecurringTaskDefinition.organization_id == self.organization_id,
                RecurringTaskDefinition.is_active.is_(True),
            )).all()
            for rule in rules:
                self._generate_recurring(rule)
            self.db.commit()
        department_id: uuid.UUID | None = None
        created_by_department_scope: uuid.UUID | None = None
        if self.user.role == UserRole.MANAGER:
            department_id = manager_department_id(self.user)
            if department_id is None:
                return [], 0
        elif self.user.role == UserRole.TEAM_LEAD:
            own_department = self.user.employee.department_id if self.user.employee else None
            if own_department is None:
                return [], 0
            department_id = own_department
            created_by_department_scope = own_department
            rows, total = self.repo.list(
                self.organization_id, department_id=department_id, created_by_department_scope=created_by_department_scope,
                statuses=statuses, recurring=recurring,
                unassigned_only=unassigned_only, offset=offset, limit=limit,
            )
            return self._responses_from_rows(rows), total
        rows, total = self.repo.list(
            self.organization_id, department_id=department_id, statuses=statuses, recurring=recurring,
            unassigned_only=unassigned_only, offset=offset, limit=limit
        )
        return self._responses_from_rows(rows), total

    def list_project(
        self,
        department_id: uuid.UUID | None,
        project_name: str,
        statuses: Sequence[TaskStatus] | None = None,
        offset: int = 0,
        limit: int = 200,
        recurring: bool | None = None,
        all_projects: bool = False,
        unassigned_only: bool = False,
    ) -> tuple[list[TaskResponse], int]:
        """One project's tasks for the board. Role-scoped like the task list: ADMIN/SUPER_ADMIN
        see any department; a MANAGER only their own (any other department -> empty)."""
        reports_to_user_id = None
        created_by_department_scope = None
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or department_id != own:
                return [], 0
        elif self.user.role == UserRole.TEAM_LEAD:
            if department_id is None:
                return [], 0
            created_by_department_scope = department_id
        rows, total = self.repo.list_project(
            self.organization_id,
            department_id=department_id,
            project_name=project_name,
            reports_to_user_id=reports_to_user_id,
            created_by_department_scope=created_by_department_scope,
            recurring=recurring,
            all_projects=all_projects,
            unassigned_only=unassigned_only,
            statuses=statuses,
            offset=offset,
            limit=limit,
        )
        return self._responses_from_rows(rows), total

    def list_department(
        self,
        department_id: uuid.UUID | None,
        statuses: Sequence[TaskStatus] | None = None,
        offset: int = 0,
        limit: int = 200,
        recurring: bool | None = None,
    ) -> tuple[list[TaskResponse], int]:
        """All of a department's tasks (Trello view). Role-scoped: ADMIN/SUPER_ADMIN any
        department; MANAGER only their own (else empty)."""
        reports_to_user_id = None
        created_by_department_scope = None
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or department_id != own:
                return [], 0
        elif self.user.role == UserRole.TEAM_LEAD:
            if department_id is None:
                return [], 0
            created_by_department_scope = department_id
        if recurring:
            department_employee_ids = select(Employee.id).where(
                Employee.department_id.is_(None) if department_id is None else Employee.department_id == department_id
            )
            rules_query = select(RecurringTaskDefinition).where(
                RecurringTaskDefinition.organization_id == self.organization_id,
                RecurringTaskDefinition.is_active.is_(True),
                or_(
                    RecurringTaskDefinition.department_id.is_(None) if department_id is None else RecurringTaskDefinition.department_id == department_id,
                    RecurringTaskDefinition.assigned_to_employee_id.in_(department_employee_ids),
                ),
            )
            if self.user.role == UserRole.TEAM_LEAD:
                rules_query = rules_query.where(or_(
                    RecurringTaskDefinition.created_by_user_id == self.user.id,
                    RecurringTaskDefinition.department_id == department_id,
                ))
            rules = self.db.scalars(rules_query).all()
            for rule in rules:
                self._generate_recurring(rule)
            if rules:
                self.db.commit()
        rows, total = self.repo.list_department(
            self.organization_id, department_id=department_id, reports_to_user_id=reports_to_user_id,
            created_by_department_scope=created_by_department_scope,
            statuses=statuses, offset=offset, limit=limit, recurring=recurring,
        )
        return self._responses_from_rows(rows), total

    def list_mine(
        self, offset: int, limit: int, statuses: Sequence[TaskStatus] | None = None, recurring: bool | None = None
    ) -> tuple[list[TaskResponse], int]:
        employee = self._my_employee()
        if recurring:
            rules = self.db.scalars(select(RecurringTaskDefinition).where(
                RecurringTaskDefinition.organization_id == self.organization_id,
                RecurringTaskDefinition.assigned_to_employee_id == employee.id,
                RecurringTaskDefinition.is_active.is_(True),
            )).all()
            for rule in rules:
                self._generate_recurring(rule)
            self.db.commit()
        rows, total = self.repo.list(
            self.organization_id, assigned_to_employee_id=employee.id, include_unassigned_created_by=self.user.id,
            statuses=statuses, recurring=recurring,
            offset=offset, limit=limit
        )
        return self._responses_from_rows(rows), total

    def _assert_can_view(self, task: Task) -> None:
        if self.user.role in (UserRole.SUPER_ADMIN, UserRole.ADMIN):
            return
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or task.department_id != own:
                raise NotFoundError("Task not found")
            return
        if self.user.role == UserRole.TEAM_LEAD:
            own_department = self.user.employee.department_id if self.user.employee else None
            creator = self.db.get(User, task.created_by_user_id) if task.created_by_user_id else None
            creator_department = creator.employee.department_id if creator and creator.employee else None
            creator_is_admin = bool(creator and creator.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN))
            if task.created_by_user_id != self.user.id and task.department_id != own_department and not (
                task.department_id is not None and creator_department == task.department_id
            ) and not (task.department_id is not None and creator_is_admin):
                raise NotFoundError("Task not found")
            return
        employee = self.user.employee
        if employee is None or (
            task.assigned_to_employee_id != employee.id
            and not (task.assigned_to_employee_id is None and task.created_by_user_id == self.user.id)
        ):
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
        if task.status not in (TaskStatus.IN_PROGRESS, TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED):
            raise BusinessRuleError("Only an in-progress task can be submitted")
        link = (data.task_sheet_link or "").strip()
        remarks = (data.employee_remarks or "").strip()
        if link:
            parsed = urlparse(link)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                raise BusinessRuleError("Enter a valid link starting with http:// or https://")
        if not link and not remarks and not self.attachments.exists_for_task(self.organization_id, task.id):
            raise BusinessRuleError("Add a work link, remarks, or an attachment before submitting")
        previous = task.status
        now = clock.utcnow()
        session = self.timer.open_session_for_task(self.organization_id, task.id)
        if session is not None:
            self.timer.close_session(session, now)
        self.timer.close_open_pauses_for_task(self.organization_id, task.id, now)
        task.task_sheet_link = link
        task.employee_remarks = remarks
        task.submitted_date = now
        task.status = (
            TaskStatus.RESUBMITTED
            if (task.rework_count > 0 or previous in (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED))
            else TaskStatus.SUBMITTED
        )
        self._log(task, TaskActivityAction.SUBMITTED, from_status=previous, to_status=task.status)
        self._notify(task.assigned_by_user_id, "Task submitted", f"'{task.task_name}' was submitted for review.", NotificationEventType.TASK_SUBMITTED, self._tasks_url(task.assigned_by_user_id))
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
        if self.user.role == UserRole.TEAM_LEAD:
            assignee = self.db.get(Employee, task.assigned_to_employee_id) if task.assigned_to_employee_id else None
            if assignee and assignee.user_id == self.user.id:
                raise ForbiddenError("A team lead cannot approve their own task")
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
        if self.user.role == UserRole.TEAM_LEAD:
            assignee = self.db.get(Employee, task.assigned_to_employee_id) if task.assigned_to_employee_id else None
            if assignee and assignee.user_id == self.user.id:
                raise ForbiddenError("A team lead cannot request rework on their own task")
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
        if task.recurring_source_id is not None:
            rule = self.db.get(RecurringTaskDefinition, task.recurring_source_id)
            if rule is not None:
                rule.is_active = False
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
        if self.user.role not in (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER, UserRole.TEAM_LEAD):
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
        elif self.user.role == UserRole.TEAM_LEAD:
            rows = self.corrections.list(self.organization_id, status=status, reports_to_user_id=self.user.id)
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
        self._assert_can_manage(task)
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
        task.last_activity = entry.created_at
        self.activity.add(entry)
        assignee_uid = self._assignee_user_id(task)
        recipient = task.assigned_by_user_id if self.user.id == assignee_uid else assignee_uid
        self._notify(recipient, "New comment", f"New comment on '{task.task_name}': {text[:120]}",
                     NotificationEventType.COMMENT, "/me/tasks" if recipient == assignee_uid else self._tasks_url(recipient))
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
