import base64
import re
import uuid
from collections import defaultdict
from datetime import date, timedelta, timezone
from urllib.parse import urlparse
from collections.abc import Sequence
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import Row, and_, false, func, or_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.task import RECURRING_OUTCOMES, RecurringTaskDefinition, Task, TaskStatus
from app.models.task_assignment import AdopsFlow, InterTeamStatus, InterTeamWorkflow, TaskAssignment, derive_task_status
from app.models.task_timer import PauseType, TaskPauseLog, TimerSession
from app.models.task_attachment import TaskAttachment
from app.models.task_activity import TaskActivityAction, TaskActivityLog
from app.models.task_correction import CorrectionStatus, TaskCorrectionRequest
from app.models.notification import Notification, NotificationEventType
from app.models.user import User
from app.repositories.attendance_repository import AttendanceRepository
from app.repositories.task_repository import TaskRepository, cross_department_clause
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
    TaskDepartmentOption,
    TaskReporterOption,
    RecurringTaskCreate,
    RecurringTaskReject,
    RecurringTaskResponse,
    RecurringTaskUpdate,
    RecurringToggleResponse,
    TaskAssigneeInfo,
    TaskRework,
    TaskSubmit,
    TaskUpdate,
    TimerSessionResponse,
)
from app.services import attendance_rules as rules_lib
from app.services import task_interteam as interteam
from app.services.task_recurring import finish_past_occurrences, has_past_occurrences, lock_recurring

_STOPWORDS = {"and", "of", "the"}

# Statuses a submitted task can be in when it reaches review.
_REVIEWABLE = (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED)
_CLOSED = (TaskStatus.COMPLETED, TaskStatus.CANCELLED, *RECURRING_OUTCOMES)
_READY = (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED, TaskStatus.COMPLETED)

# HRMS "Admin": Trakora ADMIN and MANAGER share the same task permissions; SUPER_ADMIN keeps its higher access.
ADMIN_ROLES = (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER)
# Workspaces a team lead can delegate from (HRMS ``workspace_scope``).
TEAM_SCOPES = ("team", "department", "department_mine")
DEPARTMENT_SCOPES = ("department", "department_mine")
DEPARTMENT_REQUEST_TITLE = "New task request from another department"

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

    # ---- HRMS role and rule helpers ---------------------------------------------------
    def _is_admin(self) -> bool:
        return self.user.role in ADMIN_ROLES

    def _is_tl(self) -> bool:
        return self.user.role == UserRole.TEAM_LEAD and self.user.employee is not None

    def _own_department_id(self) -> uuid.UUID | None:
        return self.user.employee.department_id if self.user.employee else None

    def _require_checked_in(self, action: str) -> None:
        """HRMS: employees and team leads must be checked in (an open work session) for task work."""
        if self.user.role not in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.TEAM_LEAD):
            return
        employee = self.user.employee
        if employee is None or AttendanceRepository(self.db).active_session(employee.id) is None:
            raise ForbiddenError(f"Check in before {action}.")

    def _is_creator(self, task_or_rule) -> bool:
        return task_or_rule.created_by_user_id == self.user.id

    def _department(self, department_id: uuid.UUID | None) -> Department | None:
        if department_id is None:
            return None
        department = self.db.get(Department, department_id)
        if department is None or department.organization_id != self.organization_id:
            raise NotFoundError("Department not found")
        return department

    def _active_employee(self, employee_id: uuid.UUID) -> Employee:
        employee = self.db.get(Employee, employee_id)
        if employee is None or employee.organization_id != self.organization_id:
            raise NotFoundError("Employee not found")
        if employee.employment_status == EmploymentStatus.INACTIVE:
            raise BusinessRuleError("Cannot assign a task to an inactive employee")
        return employee

    def _creator_info(self, user_id: uuid.UUID | None) -> tuple[UserRole | None, uuid.UUID | None]:
        if user_id is None:
            return None, None
        row = self.db.execute(
            select(User.role, Employee.department_id)
            .outerjoin(Employee, Employee.user_id == User.id)
            .where(User.id == user_id)
        ).first()
        return (row[0], row[1]) if row else (None, None)

    def _is_cross_department(self, task: Task) -> bool:
        """An employee or team lead created this task for a department other than their own."""
        role, department_id = self._creator_info(task.created_by_user_id)
        return bool(
            task.department_id is not None
            and role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.TEAM_LEAD)
            and department_id != task.department_id
        )

    def _assignments(self, task: Task) -> list[TaskAssignment]:
        return list(self.db.scalars(
            select(TaskAssignment).where(TaskAssignment.task_id == task.id).order_by(TaskAssignment.created_at)
        ))

    def _assignment_for(self, task: Task, employee_id: uuid.UUID) -> TaskAssignment | None:
        return self.db.scalar(select(TaskAssignment).where(
            TaskAssignment.task_id == task.id, TaskAssignment.employee_id == employee_id,
        ))

    def _requested_assignment(self, task: Task, assignment_id: uuid.UUID | None) -> TaskAssignment | None:
        if assignment_id is None:
            return None
        assignment = self.db.get(TaskAssignment, assignment_id)
        if assignment is None or assignment.task_id != task.id:
            raise NotFoundError("Invalid task assignment.")
        return assignment

    def _sync_assignment_status(self, task: Task) -> None:
        """The shared task's status follows every assignee's own status (HRMS sync_assignment_status)."""
        rows = self._assignments(task)
        if not rows:
            return
        self.db.flush()
        task.status = derive_task_status([row.status for row in rows])
        total = sum((row.total_time_taken or Decimal("0") for row in rows), Decimal("0"))
        task.total_time_taken = total
        task.remaining_or_over_time = (task.allotted_time - total) if task.allotted_time is not None else Decimal("0")

    def _org_today(self) -> date:
        rules = rules_lib.rules_from_settings(AttendanceRepository(self.db).get_settings(self.organization_id))
        return rules_lib.local_date(clock.utcnow(), rules)

    # ---- department request routing (HRMS: first checked-in team lead by order) ---------
    def _first_checked_in_lead(self, department_id: uuid.UUID | None) -> Employee | None:
        if department_id is None:
            return None
        leads = self.db.scalars(
            select(Employee).join(User, User.id == Employee.user_id).where(
                Employee.organization_id == self.organization_id,
                Employee.department_id == department_id,
                Employee.employment_status == EmploymentStatus.ACTIVE,
                User.role == UserRole.TEAM_LEAD,
                User.is_active.is_(True),
            ).order_by(Employee.team_lead_order.asc().nulls_last(), Employee.employee_code)
        ).all()
        attendance = AttendanceRepository(self.db)
        return next((lead for lead in leads if attendance.active_session(lead.id) is not None), None)

    def _route_department_request(self, task: Task) -> None:
        """Send a pending request to the first checked-in team lead of its department. Re-run while it is
        pending so it moves on when that lead checks out (HRMS route_pending_department_requests)."""
        lead = self._first_checked_in_lead(task.department_id)
        lead_id = lead.id if lead else None
        if task.department_request_recipient_employee_id == lead_id:
            return
        task.department_request_recipient_employee_id = lead_id
        marker = f"task={task.id}"
        stale = self.db.scalars(select(Notification).where(
            Notification.organization_id == self.organization_id,
            Notification.is_read.is_(False),
            Notification.title == DEPARTMENT_REQUEST_TITLE,
            Notification.action_url.contains(marker),
        )).all()
        for notification in stale:
            if lead is None or notification.recipient_user_id != lead.user_id:
                notification.is_read = True
        if lead is not None and lead.user_id and not any(n.recipient_user_id == lead.user_id for n in stale):
            creator = self.db.get(User, task.created_by_user_id) if task.created_by_user_id else None
            creator_name = (creator.full_name or creator.email) if creator else "A team lead"
            self.notify_repo.create(Notification(
                organization_id=self.organization_id, recipient_user_id=lead.user_id,
                sender_name=creator_name, title=DEPARTMENT_REQUEST_TITLE,
                message=f"{creator_name} requested help with '{task.task_name}'. Review the request in Departments.",
                event_type=NotificationEventType.TASK_ASSIGNED,
                action_url=f"/me/departments?view=requests&{marker}",
            ))
        self.db.flush()

    def route_pending_department_requests(self, department_id: uuid.UUID | None) -> None:
        if department_id is None:
            return
        pending = self.db.scalars(select(Task).where(
            Task.organization_id == self.organization_id,
            Task.department_id == department_id,
            Task.department_request_status == "pending",
            Task.status.not_in(RECURRING_OUTCOMES),
            cross_department_clause(),
        )).all()
        for task in pending:
            self._route_department_request(task)

    def _assert_can_manage(self, task: Task) -> None:
        """Corrections: admins and managers for any task; a team lead for their department or direct reports."""
        if self._is_admin():
            return
        if self.user.role == UserRole.TEAM_LEAD:
            own_department = self._own_department_id()
            if task.created_by_user_id == self.user.id or (own_department is not None and task.department_id == own_department):
                return
            employee = self.db.get(Employee, task.assigned_to_employee_id) if task.assigned_to_employee_id else None
            if employee is not None and employee.reports_to_user_id == self.user.id:
                return
            raise NotFoundError("Task not found")
        if task.created_by_user_id != self.user.id:
            raise NotFoundError("Task not found")

    def _assert_can_review(self, task: Task, assignment: TaskAssignment | None = None) -> None:
        """HRMS: admins review everything; the workflow creator reviews inter-team steps; a team lead reviews
        work done by their direct reports."""
        if self._is_admin():
            return
        if task.inter_team_workflow_id is not None:
            workflow = self.db.get(InterTeamWorkflow, task.inter_team_workflow_id)
            if workflow is not None and workflow.created_by_user_id == self.user.id:
                return
        if self._is_tl() and self._tl_can_review(task, assignment):
            return
        raise ForbiddenError("You can't review this task.")

    def _tl_can_review(self, task: Task, assignment: TaskAssignment | None = None) -> bool:
        """HRMS _can_review_task for a team lead: the task's reporter, or the lead of the person doing it
        (they report to this lead, or work in this lead's department). Nobody reviews their own work."""
        me = self.user.employee
        if assignment is not None:
            worker_ids = [assignment.employee_id]
        elif task.assigned_to_employee_id:
            worker_ids = [task.assigned_to_employee_id]
        else:
            worker_ids = [a.employee_id for a in self._assignments(task)]
        if me is not None and me.id in worker_ids:
            return False
        if task.reporter_user_id == self.user.id:
            return True
        for worker_id in worker_ids:
            worker = self.db.get(Employee, worker_id) if worker_id else None
            if worker is None or worker.employment_status != EmploymentStatus.ACTIVE:
                continue
            if worker.reports_to_user_id == self.user.id:
                return True
            if me is not None and me.department_id is not None and worker.department_id == me.department_id:
                return True
        return False

    def _assert_is_assignee(self, task: Task) -> Employee:
        employee = self._my_employee()
        if task.assigned_to_employee_id != employee.id and self._assignment_for(task, employee.id) is None:
            raise NotFoundError("Task not found")
        return employee

    def _worker_context(self, task: Task, action: str) -> tuple[Employee, TaskAssignment | None]:
        """Checks shared by start/pause/resume/submit (HRMS timer guards)."""
        self._require_checked_in(f"{action} task work")
        employee = self._assert_is_assignee(task)
        if task.recurring_source_id is not None:
            # A page left open overnight must not work on yesterday's occurrence.
            self.sync_recurring()
            if task.status in RECURRING_OUTCOMES:
                raise BusinessRuleError(f"This recurring task is closed ({task.status.value.lower()}).")
        if interteam.step_blocked(self.db, task):
            raise ConflictError("This series is not active yet.")
        if task.department_request_status == "pending" and self._is_cross_department(task):
            raise ForbiddenError(
                "This external task must be approved by the destination team lead before you can work on it."
            )
        return employee, self._assignment_for(task, employee.id)

    def _resolve_assignee(self, employee_id: uuid.UUID) -> Employee:
        employee = self._active_employee(employee_id)
        if self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT):
            own = self._my_employee()
            if employee.id != own.id:
                raise ForbiddenError("Employees can only assign tasks to themselves")
        return employee

    def _team_lead_board_scope(self, department_id: uuid.UUID | None) -> "tuple[uuid.UUID, bool] | None":
        """(lead user id, is their own department) for a team lead's Departments board, else None."""
        if self.user.role != UserRole.TEAM_LEAD or department_id is None:
            return None
        own = self.user.employee.department_id if self.user.employee else None
        return self.user.id, own == department_id

    def _resolve_reporter(self, reporter_id: uuid.UUID | None) -> User | None:
        if reporter_id is None:
            return None
        reporter = self.db.get(User, reporter_id)
        if reporter is None or reporter.organization_id != self.organization_id or not reporter.is_active:
            raise NotFoundError("Reporter not found")
        return reporter

    def department_options(self) -> list[TaskDepartmentOption]:
        """Every department of the organization, by name, with its active headcount."""
        headcount = (
            select(func.count(Employee.id))
            .where(Employee.department_id == Department.id, Employee.employment_status == EmploymentStatus.ACTIVE)
            .scalar_subquery()
        )
        rows = self.db.execute(
            select(Department.id, Department.name, headcount)
            .where(Department.organization_id == self.organization_id)
            .order_by(Department.name)
        ).all()
        return [TaskDepartmentOption(id=row[0], name=row[1], employee_count=row[2] or 0) for row in rows]

    def reporter_options(self, department_id: uuid.UUID | None = None) -> list[TaskReporterOption]:
        """Admins, team leads, and configured Reporting To people available as task reporters."""
        if self.user.role == UserRole.TEAM_LEAD:
            department_id = department_id or (self.user.employee.department_id if self.user.employee else None)
            department = self.db.get(Department, department_id) if department_id else None
            if department_id and (department is None or department.organization_id != self.organization_id):
                raise NotFoundError("Department not found")
        elif self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT):
            department_id = self.user.employee.department_id if self.user.employee else None
        elif department_id is not None:
            department = self.db.get(Department, department_id)
            if department is None or department.organization_id != self.organization_id:
                raise NotFoundError("Department not found")

        # Reporter choices are organization admins, this department's leads, and each employee's
        # configured Reporting To person (which can be a lead from another department).
        users = self.db.scalars(select(User).where(
            User.organization_id == self.organization_id,
            User.is_active.is_(True),
            User.role.in_((UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER)),
        )).all()
        options = [TaskReporterOption(
            user_id=user.id, name=user.full_name or user.email, role=user.role,
        ) for user in users]

        reporting_to = select(Employee.reports_to_user_id).where(
            Employee.organization_id == self.organization_id,
            Employee.employment_status == EmploymentStatus.ACTIVE,
            Employee.reports_to_user_id.is_not(None),
        )
        if department_id is not None:
            reporting_to = reporting_to.where(Employee.department_id == department_id)
        reporting_ids = set(self.db.scalars(reporting_to).all())
        own = self.user.employee if self.user.employee else None
        if own is not None and own.reports_to_user_id:
            reporting_ids.add(own.reports_to_user_id)

        lead_scope = [
            User.organization_id == self.organization_id,
            User.is_active.is_(True),
            User.role == UserRole.TEAM_LEAD,
            Employee.organization_id == self.organization_id,
            Employee.employment_status == EmploymentStatus.ACTIVE,
        ]
        if department_id is not None:
            lead_scope.append(or_(Employee.department_id == department_id, User.id.in_(reporting_ids)))
        lead_rows = self.db.execute(
            select(User, Employee, Department.name)
            .join(Employee, Employee.user_id == User.id)
            .outerjoin(Department, Department.id == Employee.department_id)
            .where(*lead_scope)
        ).all()
        options.extend(TaskReporterOption(
            user_id=user.id,
            name=f"{employee.first_name} {employee.last_name or ''}".strip() or user.full_name or user.email,
            role=user.role,
            department_name=department_name,
            team_lead_order=employee.team_lead_order,
        ) for user, employee, department_name in lead_rows)

        listed = {option.user_id for option in options}
        reporting_ids -= listed
        if reporting_ids:
            for user, employee, department_name in self.db.execute(
                select(User, Employee, Department.name)
                .outerjoin(Employee, Employee.user_id == User.id)
                .outerjoin(Department, Department.id == Employee.department_id)
                .where(User.organization_id == self.organization_id, User.is_active.is_(True),
                       User.id.in_(list(reporting_ids)))
            ).all():
                name = (f"{employee.first_name} {employee.last_name or ''}".strip() if employee else "") \
                    or user.full_name or user.email
                options.append(TaskReporterOption(
                    user_id=user.id, name=name, role=user.role, department_name=department_name,
                    is_reporting_to=True,
                ))

        return sorted(options, key=lambda option: (
            option.is_reporting_to,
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
        if user.full_name:
            return user.full_name
        employee = user.employee
        if employee:
            employee_name = f"{employee.first_name} {employee.last_name or ''}".strip()
            if employee_name:
                return employee_name
        return user.email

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
        return self._enrich([self._build(
            task,
            assignee_name=self._full_name(employee.first_name, employee.last_name) if employee else "",
            assignee_code=employee.employee_code if employee else "",
            department_name=department.name if department else None,
            assigned_by_name=assigner.email if assigner else None,
            reporter_name=self._user_display(users_by_id.get(task.reporter_user_id)) if task.reporter_user_id else None,
            created_by_name=self._user_display(users_by_id.get(task.created_by_user_id)) if task.created_by_user_id else None,
            approved_by_name=self._user_display(users_by_id.get(task.reviewed_by_user_id)) if task.reviewed_by_user_id else None,
            attachments=self._attachment_responses(atts, users_by_id),
        )])[0]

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
        return self._enrich(result)

    def _enrich(self, responses: list[TaskResponse]) -> list[TaskResponse]:
        """Adds what HRMS screens need: every assignee of a shared task, inter-team step details, who created
        the task (role and department) and whether it is a cross-department (external) task."""
        if not responses:
            return responses
        ids = [r.id for r in responses]
        assignees: dict[uuid.UUID, list[TaskAssigneeInfo]] = defaultdict(list)
        for a, first, last, code in self.db.execute(
            select(TaskAssignment, Employee.first_name, Employee.last_name, Employee.employee_code)
            .join(Employee, Employee.id == TaskAssignment.employee_id)
            .where(TaskAssignment.organization_id == self.organization_id, TaskAssignment.task_id.in_(ids))
            .order_by(TaskAssignment.created_at)
        ).all():
            assignees[a.task_id].append(TaskAssigneeInfo(
                assignment_id=a.id, employee_id=a.employee_id, name=self._full_name(first, last),
                employee_code=code or "", allotted_time=float(a.allotted_time or 0), status=a.status,
                total_time_taken=float(a.total_time_taken or 0), task_sheet_link=a.task_sheet_link or "",
                employee_remarks=a.employee_remarks or "", submitted_date=a.submitted_date,
                quality_of_task=a.quality_of_task, rating=a.rating, reviewer_remarks=a.reviewer_remarks or "",
                reviewed_date=a.reviewed_date, rework_count=a.rework_count or 0,
            ))
        creator_ids = {r.created_by_user_id for r in responses if r.created_by_user_id}
        creators = {
            uid: (role, dept) for uid, role, dept in self.db.execute(
                select(User.id, User.role, Employee.department_id)
                .outerjoin(Employee, Employee.user_id == User.id)
                .where(User.id.in_(list(creator_ids)))
            ).all()
        } if creator_ids else {}
        workflow_ids = {r.inter_team_workflow_id for r in responses if r.inter_team_workflow_id}
        workflows = {
            w.id: w for w in self.db.scalars(select(InterTeamWorkflow).where(InterTeamWorkflow.id.in_(list(workflow_ids))))
        } if workflow_ids else {}
        flow_ids = {w.adops_flow_id for w in workflows.values() if w.adops_flow_id}
        flows = {
            flow.id: flow for flow in self.db.scalars(select(AdopsFlow).where(AdopsFlow.id.in_(list(flow_ids))))
        } if flow_ids else {}
        recipient_ids = {r.department_request_recipient_employee_id for r in responses if r.department_request_recipient_employee_id}
        recipients = {
            e.id: self._full_name(e.first_name, e.last_name)
            for e in self.db.scalars(select(Employee).where(Employee.id.in_(list(recipient_ids))))
        } if recipient_ids else {}
        enriched = []
        for r in responses:
            role, creator_department = creators.get(r.created_by_user_id, (None, None))
            workflow = workflows.get(r.inter_team_workflow_id) if r.inter_team_workflow_id else None
            flow = flows.get(workflow.adops_flow_id) if workflow else None
            shared = assignees.get(r.id, [])
            enriched.append(r.model_copy(update={
                "assignees": shared,
                # HRMS Task.assignee_name: a shared task is listed under all of its people.
                **({"assignee_name": ", ".join(a.name for a in shared if a.name)}
                   if shared and not r.assigned_to_employee_id else {}),
                "created_by_role": role,
                "created_by_department_id": creator_department,
                "is_external": bool(
                    r.department_id is not None and role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.TEAM_LEAD)
                    and creator_department != r.department_id
                ),
                "department_request_recipient_name": recipients.get(r.department_request_recipient_employee_id),
                "inter_team_code": workflow.workflow_code if workflow else None,
                "inter_team_total_steps": workflow.total_steps if workflow else None,
                "inter_team_current_step": workflow.current_step if workflow else None,
                "inter_team_status": workflow.status if workflow else None,
                "adops_code": flow.flow_code if flow else None,
                "adops_status": flow.status if flow else None,
                "adops_project_order": workflow.adops_project_order if flow else None,
                "is_adops_final": bool(workflow and workflow.is_adops_final),
            }))
        return enriched

    @staticmethod
    def assignment_row(response: TaskResponse, info: TaskAssigneeInfo) -> TaskResponse:
        """One assignee's own view of a shared task (HRMS serialize_assignment_task)."""
        allotted = info.allotted_time
        return response.model_copy(update={
            "assignment_id": info.assignment_id,
            "assigned_to_employee_id": info.employee_id,
            "assignee_name": info.name,
            "assignee_code": info.employee_code,
            "allotted_time": allotted,
            "status": info.status,
            "total_time_taken": info.total_time_taken,
            "remaining_or_over_time": round(allotted - info.total_time_taken, 2),
            "task_sheet_link": info.task_sheet_link,
            "employee_remarks": info.employee_remarks,
            "submitted_date": info.submitted_date,
            "quality_of_task": info.quality_of_task,
            "rating": info.rating,
            "admin_remarks": info.reviewer_remarks,
            "reviewed_date": info.reviewed_date,
            "rework_count": info.rework_count,
        })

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
            inter_team_workflow_id=task.inter_team_workflow_id,
            inter_team_sequence=task.inter_team_sequence,
            inter_team_is_active=bool(task.inter_team_is_active),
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
        if user is not None and user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT):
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
        if self.user.role == UserRole.TEAM_LEAD:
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
        """HRMS quick create. Employees create only their own tasks; team leads delegate from their team
        (themselves and direct reports) or a department board (anyone in that department); admins and
        managers assign anyone. A team lead's task for another department waits for that department's lead."""
        is_admin = self._is_admin()
        if not is_admin:
            self._require_checked_in("creating a task")
        me = None if is_admin else self._my_employee()
        is_tl = self._is_tl()
        scope = data.workspace_scope
        if not is_admin and scope in DEPARTMENT_SCOPES and not is_tl:
            raise ForbiddenError("Only team leads can create tasks on another department board.")
        reporter = self._resolve_reporter(data.reporter_user_id)
        department = self._department(data.department_id)

        employee: Employee | None = None
        validated: list[tuple[Employee, Decimal]] = []
        if data.assignees:
            if not is_admin and (not is_tl or scope not in TEAM_SCOPES):
                raise ForbiddenError(
                    "Only admins or team leads creating from a team or department workspace can assign a task to multiple people."
                )
            if len(data.assignees) < 2:
                raise BusinessRuleError("Select at least two people for a multi-assignee task.")
            seen: set[uuid.UUID] = set()
            for item in data.assignees:
                if item.employee_id in seen:
                    raise BusinessRuleError("An employee can only be assigned once to the same task.")
                seen.add(item.employee_id)
                person = self._active_employee(item.employee_id)
                if is_tl:
                    if scope in DEPARTMENT_SCOPES:
                        if department is None:
                            raise BusinessRuleError("Select the destination department.")
                        allowed = person.department_id == department.id
                    else:
                        allowed = person.id == me.id or person.reports_to_user_id == self.user.id
                    if not allowed:
                        raise ForbiddenError("Choose active employees you are authorized to assign.")
                validated.append((person, Decimal(str(item.allotted_time))))
            if department is None:
                department = self._department(validated[0][0].department_id)
        elif not is_admin and (not is_tl or scope == "mine"):
            # A personal workspace task always belongs to its creator, whatever the client sent.
            employee = me
        elif data.assigned_to_employee_id:
            employee = self._active_employee(data.assigned_to_employee_id)
            if is_tl:
                own_team = employee.id == me.id or employee.reports_to_user_id == self.user.id
                effective_scope = scope or ("team" if own_team else "department")
                if effective_scope in DEPARTMENT_SCOPES:
                    target = department.id if department else employee.department_id
                    if employee.department_id != target:
                        raise ForbiddenError("Choose an active employee from the selected department.")
                elif not own_team:
                    raise ForbiddenError("You can assign tasks to yourself or your active direct reports.")
        if employee is not None:
            department = self._department(employee.department_id)
        elif department is None and not is_admin:
            department = self._department(me.department_id)

        needs_approval = bool(not is_admin and employee is not None and employee.department_id != me.department_id)
        allotted = (
            sum((hours for _, hours in validated), Decimal("0")) if validated
            else Decimal(str(data.allotted_time)) if data.allotted_time is not None else None
        )
        task = Task(
            organization_id=self.organization_id,
            task_code=self.repo.next_task_code(self.organization_id, "NTASK"),
            sub_task_code=(
                self.repo.next_sub_task_code(self.organization_id, f"N{get_department_prefix(department.name)}")
                if department else None
            ),
            department_id=department.id if department else None,
            department=department.name if department else "",
            project_name=data.project_name,
            task_name=data.task_name,
            task_details=data.task_details,
            assigned_to_employee_id=employee.id if employee else None,
            assigned_by_user_id=self.user.id,
            reporter_user_id=reporter.id if reporter else (self.user.id if "reporter_user_id" not in data.model_fields_set else None),
            created_by_user_id=self.user.id,
            priority=data.priority,
            start_date=data.start_date,
            assigned_date=clock.utcnow().date() if (employee or validated) else None,
            due_date=data.due_date,
            due_time=data.due_time,
            allotted_time=allotted,
            status=TaskStatus.NOT_STARTED,
            department_request_status="pending" if needs_approval else "not_requested",
        )
        self.repo.add(task)
        for person, hours in validated:
            self.db.add(TaskAssignment(
                organization_id=self.organization_id, task_id=task.id, employee_id=person.id, allotted_time=hours,
            ))
        self.db.flush()
        note = (
            "Waiting for department lead approval" if needs_approval
            else f"Assigned to {', '.join(p.employee_code for p, _ in validated)}" if validated
            else f"Assigned to {employee.employee_code}" if employee else "Added to backlog"
        )
        self._log(task, TaskActivityAction.CREATED, to_status=task.status, note=note)
        if needs_approval:
            self._log(task, TaskActivityAction.DEPARTMENT_REQUEST_SENT,
                      note=f"Department approval requested from {department.name}")
            self._route_department_request(task)
        elif validated:
            for person, hours in validated:
                self._notify(person.user_id, "New task assigned", f"You were assigned '{task.task_name}' ({hours} hours).",
                             NotificationEventType.TASK_ASSIGNED, f"{self._tasks_url(person.user_id)}?task={task.id}")
        elif employee:
            self._notify(employee.user_id, "New task assigned", f"You were assigned '{task.task_name}'.",
                         NotificationEventType.TASK_ASSIGNED, f"{self._tasks_url(employee.user_id)}?task={task.id}")
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def list_department_requests(
        self, request_status: str, offset: int, limit: int, recurring: bool | None = None,
    ) -> tuple[list[TaskResponse], int]:
        """HRMS: pending requests go to the routed team lead (admins see all of them); approved and rejected
        lists are the outcomes of the requests this team lead created."""
        if request_status not in {"pending", "approved", "rejected"}:
            raise BusinessRuleError("Invalid department request status")
        conditions = [cross_department_clause(), Task.department_request_status == request_status,
                      Task.inter_team_workflow_id.is_(None)]
        if recurring is not None:
            conditions.append(Task.recurring_source_id.is_not(None) if recurring else Task.recurring_source_id.is_(None))
        if recurring is not False:
            self.sync_recurring()
        if request_status == "pending":
            conditions.append(Task.status.not_in(RECURRING_OUTCOMES))  # that day has passed
        if not self._is_admin():
            own_department = self._own_department_id()
            if not self._is_tl() or own_department is None:
                raise ForbiddenError("Only a department team lead can review these requests")
            if request_status == "pending":
                self.route_pending_department_requests(own_department)
                self.db.commit()
                conditions += [Task.department_id == own_department,
                               Task.department_request_recipient_employee_id == self.user.employee.id]
            else:
                conditions.append(Task.created_by_user_id == self.user.id)
        rows, total = self.repo.list_where(self.organization_id, conditions, offset=offset, limit=limit)
        return self._responses_from_rows(rows), total

    def decide_department_request(self, task_id: uuid.UUID, data: DepartmentTaskDecision) -> TaskResponse:
        """Only an admin or the team lead the request was routed to may decide it (HRMS)."""
        is_admin = self._is_admin()
        if not is_admin and not self._is_tl():
            raise ForbiddenError("Only an admin or receiving team lead can decide department requests.")
        task = self.db.scalar(select(Task).where(
            Task.organization_id == self.organization_id, Task.id == task_id).with_for_update())
        if task is None:
            raise NotFoundError("Department task request not found")
        if task.department_request_status == "pending" and not is_admin:
            self._route_department_request(task)
        own_department = self._own_department_id()
        if (
            not self._is_cross_department(task) or task.assigned_to_employee_id is None
            or (not is_admin and (
                task.department_id != own_department
                or task.department_request_recipient_employee_id != self.user.employee.id
            ))
        ):
            raise ForbiddenError("This task is not a request for your department.")
        if task.department_request_status != "pending":
            raise ConflictError("This department request has already been decided.")
        if task.status in RECURRING_OUTCOMES:
            raise ConflictError("The day of this recurring task has already passed.")

        now = clock.utcnow()
        approve = data.decision == "APPROVE"
        if approve and data.assigned_to_employee_id and data.assigned_to_employee_id != task.assigned_to_employee_id:
            employee = self._active_employee(data.assigned_to_employee_id)
            if employee.department_id != task.department_id:
                raise ForbiddenError("Requests can only be assigned to employees in the task's department")
            task.assigned_to_employee_id = employee.id
        task.department_request_status = "approved" if approve else "rejected"
        task.department_request_decided_by_user_id = self.user.id
        task.department_request_decided_at = now
        if not approve and task.recurring_source_id is not None:
            rule = self.db.get(RecurringTaskDefinition, task.recurring_source_id)
            if rule is not None:
                rule.assigned_to_employee_id = None
                for later in self.db.scalars(select(Task).where(
                    Task.recurring_source_id == rule.id, Task.id != task.id,
                    Task.status == TaskStatus.NOT_STARTED, Task.generated_for_date >= self._org_today(),
                )):
                    later.assigned_to_employee_id = None
                    later.department_request_status = "rejected"
                    later.department_request_decided_by_user_id = self.user.id
                    later.department_request_decided_at = now
        self.db.flush()
        self._log(
            task,
            TaskActivityAction.DEPARTMENT_REQUEST_APPROVED if approve else TaskActivityAction.DEPARTMENT_REQUEST_REJECTED,
            note=f"Department request {task.department_request_status} by {self.user.full_name or self.user.email}",
        )
        outcome = "approved" if approve else "rejected"
        self._notify(task.created_by_user_id, f"Department task request {outcome}",
                     f"{self.user.full_name or self.user.email} {outcome} your request for '{task.task_name}'.",
                     NotificationEventType.TASK_ASSIGNED,
                     f"/me/departments?tab={outcome}_requests&task={task.id}")
        activated = False
        if task.inter_team_workflow_id is not None:
            if approve:
                activated = interteam.department_request_approved(self.db, task)
            else:
                interteam.department_request_rejected(self.db, task)
        if approve and task.assigned_to_employee_id and (task.inter_team_workflow_id is None or activated):
            assignee = self.db.get(Employee, task.assigned_to_employee_id)
            tab = "list" if task.inter_team_workflow_id else "external"
            self._notify(assignee.user_id if assignee else None, "External task approved",
                         f"Your external task '{task.task_name}' was approved and is ready to work on.",
                         NotificationEventType.TASK_ASSIGNED, f"/me/tasks?tab={tab}&task={task.id}")
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def create_recurring(self, data: RecurringTaskCreate) -> RecurringTaskResponse:
        if not self._is_admin():
            self._require_checked_in("creating a recurring task")
        personal_workspace = self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT) or (
            self.user.role == UserRole.TEAM_LEAD and data.workspace_scope == "mine"
        )
        employee = self._my_employee() if personal_workspace else (
            self._resolve_assignee(data.assigned_to_employee_id) if data.assigned_to_employee_id else None
        )
        if employee is None and self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT):
            employee = self._my_employee()
        weekdays = sorted(set(data.weekdays))
        if not weekdays:
            raise BusinessRuleError("Choose at least one recurring weekday")
        if data.end_date is not None and data.end_date < data.start_date:
            raise BusinessRuleError("The end date cannot be before the start date")
        department_id = employee.department_id if employee else data.department_id or self._own_department_id()
        self._department(department_id)
        if self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT) and department_id != self._own_department_id():
            raise ForbiddenError("You can only create recurring tasks in your own department")
        reporter = self._resolve_reporter(data.reporter_user_id)
        lock_recurring(self.db, self.organization_id)
        rule = RecurringTaskDefinition(
            organization_id=self.organization_id, task_code=self.repo.next_recurring_code(self.organization_id),
            task_name=data.task_name, project_name=data.project_name,
            task_details=data.task_details, assigned_to_employee_id=employee.id if employee else None,
            department_id=department_id, created_by_user_id=self.user.id,
            reporter_user_id=reporter.id if reporter else (self.user.id if "reporter_user_id" not in data.model_fields_set else None),
            priority=data.priority, allotted_time=Decimal(str(data.allotted_time)) if data.allotted_time is not None else None,
            start_date=data.start_date, end_date=data.end_date, weekdays=weekdays, excluded_dates=[], is_active=True,
        )
        self.db.add(rule)
        self.db.flush()
        self._generate_recurring(rule)
        finish_past_occurrences(self.db, self.organization_id, self._org_today())
        first = self.db.scalar(select(Task).where(Task.recurring_source_id == rule.id).order_by(Task.generated_for_date))
        if employee is not None and first is not None and first.department_request_status != "pending":
            self._notify(employee.user_id, "New recurring task assigned",
                         f"{self.user.full_name or self.user.email} assigned you a recurring task: '{rule.task_name}'.",
                         NotificationEventType.TASK_ASSIGNED, f"{self._tasks_url(employee.user_id)}?task={first.id}")
        self.db.commit()
        self.db.refresh(rule)
        return self._recurring_response(rule)

    def _recurring_response(self, rule: RecurringTaskDefinition) -> RecurringTaskResponse:
        employee = self.db.get(Employee, rule.assigned_to_employee_id) if rule.assigned_to_employee_id else None
        assignee = self.db.get(User, employee.user_id) if employee else None
        creator = self.db.get(User, rule.created_by_user_id) if rule.created_by_user_id else None
        assignee_name = self._user_display(assignee) if assignee else None
        return RecurringTaskResponse(
            id=rule.id, task_code=rule.task_code, task_name=rule.task_name, project_name=rule.project_name, task_details=rule.task_details,
            assigned_to_employee_id=rule.assigned_to_employee_id, assignee_name=assignee_name, department_id=rule.department_id,
            reporter_user_id=rule.reporter_user_id, created_by_user_id=rule.created_by_user_id,
            created_by_name=self._user_display(creator), priority=rule.priority,
            allotted_time=float(rule.allotted_time) if rule.allotted_time is not None else None,
            start_date=rule.start_date, end_date=rule.end_date, weekdays=rule.weekdays or [],
            excluded_dates=rule.excluded_dates or [], is_active=rule.is_active, created_at=rule.created_at,
        )

    def list_recurring_definitions(
        self, scope: str = "mine", department_id: uuid.UUID | None = None, project_name: str = "",
    ) -> list[RecurringTaskResponse]:
        """HRMS schedule list: admins see every schedule; a team lead sees their team's or a department's;
        anyone else sees schedules assigned to or created by them."""
        stmt = select(RecurringTaskDefinition).where(RecurringTaskDefinition.organization_id == self.organization_id,
                                                     RecurringTaskDefinition.deleted_at.is_(None))
        if not self._is_admin():
            employee = self.user.employee
            if employee is None:
                return []
            if scope == "team":
                if not self._is_tl():
                    raise ForbiddenError("Team Lead access is required.")
                reports = select(Employee.id).where(Employee.reports_to_user_id == self.user.id,
                                                    Employee.employment_status == EmploymentStatus.ACTIVE)
                # The team schedule is the reports' workload plus schedules authored by
                # this TL. Keep the TL's own assigned schedules on their personal page.
                stmt = stmt.where(and_(
                    or_(
                        RecurringTaskDefinition.assigned_to_employee_id.in_(reports),
                        RecurringTaskDefinition.created_by_user_id == self.user.id,
                    ),
                    or_(
                        RecurringTaskDefinition.assigned_to_employee_id.is_(None),
                        RecurringTaskDefinition.assigned_to_employee_id != employee.id,
                    ),
                ))
            elif scope in DEPARTMENT_SCOPES:
                if not self._is_tl() or department_id is None:
                    raise ForbiddenError("Team Lead access and a department are required.")
                stmt = stmt.where(RecurringTaskDefinition.department_id == department_id)
            else:
                stmt = stmt.where(or_(
                    RecurringTaskDefinition.assigned_to_employee_id == employee.id,
                    RecurringTaskDefinition.created_by_user_id == self.user.id,
                ))
        if department_id is not None and (self._is_admin() or scope != "mine"):
            stmt = stmt.where(RecurringTaskDefinition.department_id == department_id)
        if project_name:
            stmt = stmt.where(RecurringTaskDefinition.project_name == project_name)
        rules = self.db.scalars(stmt.order_by(RecurringTaskDefinition.created_at.desc())).all()
        return [self._recurring_response(rule) for rule in rules]

    def _recurring_or_404(self, definition_id: uuid.UUID) -> RecurringTaskDefinition:
        rule = self.db.scalar(select(RecurringTaskDefinition).where(
            RecurringTaskDefinition.id == definition_id,
            RecurringTaskDefinition.organization_id == self.organization_id,
            RecurringTaskDefinition.deleted_at.is_(None),
        ))
        if rule is None:
            raise NotFoundError("Recurring task not found")
        return rule

    def get_recurring(self, definition_id: uuid.UUID) -> RecurringTaskResponse:
        rule = self._recurring_or_404(definition_id)
        if not self._is_admin():
            employee = self.user.employee
            same_department = self._is_tl() and rule.department_id is not None and rule.department_id == self._own_department_id()
            if employee is None or not (
                rule.assigned_to_employee_id == employee.id or rule.created_by_user_id == self.user.id or same_department
            ):
                raise ForbiddenError("Not authorized.")
        return self._recurring_response(rule)

    def update_recurring(self, definition_id: uuid.UUID, data: RecurringTaskUpdate) -> RecurringTaskResponse:
        """Edit a schedule (creator only) and bring its not-started occurrences from today onwards in line."""
        rule = self._recurring_or_404(definition_id)
        if not self._is_creator(rule):
            raise ForbiddenError("Only the schedule creator can edit it.")
        # Days up to today follow the old settings; the edit applies from today and never adds past days.
        self.sync_recurring()
        fields = data.model_fields_set
        if "assigned_to_employee_id" in fields:
            employee = self._resolve_assignee(data.assigned_to_employee_id) if data.assigned_to_employee_id else None
            rule.assigned_to_employee_id = employee.id if employee else None
            if employee is not None:
                rule.department_id = employee.department_id
        if "reporter_user_id" in fields:
            reporter = self._resolve_reporter(data.reporter_user_id)
            rule.reporter_user_id = reporter.id if reporter else None
        for field in ("task_name", "project_name", "task_details", "priority", "start_date"):
            if field in fields and getattr(data, field) is not None:
                setattr(rule, field, getattr(data, field))
        if "end_date" in fields:
            rule.end_date = data.end_date
        if "allotted_time" in fields:
            rule.allotted_time = Decimal(str(data.allotted_time)) if data.allotted_time is not None else None
        if "weekdays" in fields and data.weekdays is not None:
            if not data.weekdays:
                raise BusinessRuleError("Choose at least one recurring weekday")
            rule.weekdays = sorted(set(data.weekdays))
        if "excluded_dates" in fields and data.excluded_dates is not None:
            rule.excluded_dates = sorted({d.isoformat() for d in data.excluded_dates})
        if rule.end_date is not None and rule.end_date < rule.start_date:
            raise BusinessRuleError("The end date cannot be before the start date")

        department = self._department(rule.department_id)
        excluded = set(rule.excluded_dates or [])
        for task in self.db.scalars(select(Task).where(
            Task.recurring_source_id == rule.id, Task.status == TaskStatus.NOT_STARTED,
            Task.generated_for_date >= self._org_today(),
        )).all():
            day = task.generated_for_date
            if (
                day < rule.start_date or (rule.end_date and day > rule.end_date)
                or day.weekday() not in (rule.weekdays or []) or day.isoformat() in excluded
            ):
                self.db.delete(task)
                continue
            task.project_name = rule.project_name
            task.department_id = rule.department_id
            task.department = department.name if department else ""
            task.task_name = rule.task_name
            task.task_details = rule.task_details
            task.assigned_to_employee_id = rule.assigned_to_employee_id
            task.priority = rule.priority
            task.allotted_time = rule.allotted_time
        self.db.flush()
        if rule.generated_through is not None:
            rule.generated_through = self._org_today() - timedelta(days=1)
        self._generate_recurring(rule)
        self.db.commit()
        self.db.refresh(rule)
        return self._recurring_response(rule)

    def toggle_recurring_date(self, definition_id: uuid.UUID, day: date) -> RecurringToggleResponse:
        """Skip one date of a schedule, or include it again (creator only). Skipping removes that day's task
        if work has not started on it."""
        rule = self._recurring_or_404(definition_id)
        if not self._is_creator(rule):
            raise ForbiddenError("You do not have permission to edit this schedule.")
        excluded = list(rule.excluded_dates or [])
        key = day.isoformat()
        if key in excluded:
            excluded.remove(key)
            rule.excluded_dates = excluded
            self.db.flush()
            self._generate_recurring(rule, day=day)
            finish_past_occurrences(self.db, self.organization_id, self._org_today())
            action = "included"
        else:
            excluded.append(key)
            rule.excluded_dates = excluded
            for task in self.db.scalars(select(Task).where(
                Task.recurring_source_id == rule.id, Task.generated_for_date == day,
                Task.status == TaskStatus.NOT_STARTED,
            )).all():
                self.db.delete(task)
            action = "excluded"
        self.db.commit()
        self.db.refresh(rule)
        return RecurringToggleResponse(action=action, date=day, definition=self._recurring_response(rule))

    def stop_recurring(self, definition_id: uuid.UUID) -> None:
        rule = self._recurring_or_404(definition_id)
        if not self._is_creator(rule):
            raise ForbiddenError("Only the schedule creator can stop it.")
        rule.is_active = False
        self.db.commit()

    def sync_recurring(self) -> None:
        """HRMS: before recurring work is read, finish the days that have passed and create the occurrences that
        are due. Does nothing (and takes no lock) when everything is already up to date."""
        today = self._org_today()
        active = (
            RecurringTaskDefinition.organization_id == self.organization_id,
            RecurringTaskDefinition.is_active.is_(True), RecurringTaskDefinition.deleted_at.is_(None),
            RecurringTaskDefinition.start_date <= today,
            or_(RecurringTaskDefinition.generated_through.is_(None),
                RecurringTaskDefinition.generated_through < func.least(today, RecurringTaskDefinition.end_date)),
        )
        if (
            self.db.scalar(select(RecurringTaskDefinition.id).where(*active).limit(1)) is None
            and not has_past_occurrences(self.db, self.organization_id, today)
        ):
            return
        lock_recurring(self.db, self.organization_id)
        for rule in self.db.scalars(
            select(RecurringTaskDefinition).where(*active).execution_options(populate_existing=True)
        ).all():
            self._generate_recurring(rule)
        finish_past_occurrences(self.db, self.organization_id, today)
        self.db.commit()

    def _generate_recurring(self, rule: RecurringTaskDefinition, *, day: date | None = None) -> None:
        """Create the occurrences due since the last run, or only ``day`` (a date included again)."""
        # One generator per organization at a time: two people opening the list together must not both
        # create the same day's task. Released when the surrounding transaction ends.
        lock_recurring(self.db, rule.organization_id)
        # "Today" is the organization's day, not UTC's (in India, UTC is still on yesterday until 05:30).
        today = self._org_today()
        end = min(today, rule.end_date) if rule.end_date else today
        if not rule.is_active or rule.deleted_at is not None or rule.start_date > end:
            return
        if day is not None:
            if not rule.start_date <= day <= end:
                return
            cursor = end = day
        else:
            cursor = rule.start_date
            if rule.generated_through is not None:
                cursor = max(cursor, rule.generated_through + timedelta(days=1))
        if cursor > end:
            return
        existing = set(self.db.scalars(select(Task.generated_for_date).where(
            Task.recurring_source_id == rule.id, Task.generated_for_date >= cursor)).all())
        excluded = set(rule.excluded_dates or [])
        weekdays = set(rule.weekdays or [])
        due = []
        while cursor <= end:
            if cursor.weekday() in weekdays and cursor.isoformat() not in excluded and cursor not in existing:
                due.append(cursor)
            cursor += timedelta(days=1)
        if day is None:
            rule.generated_through = end
        if not due:
            return

        employee = self.db.get(Employee, rule.assigned_to_employee_id) if rule.assigned_to_employee_id else None
        department_id = employee.department_id if employee else rule.department_id
        department = self.db.get(Department, department_id) if department_id else None
        creator_role, creator_department_id = self._creator_info(rule.created_by_user_id)
        needs_department_approval = bool(
            employee is not None and creator_role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.TEAM_LEAD)
            and department_id != creator_department_id
        )
        prefix = f"R{get_department_prefix(department.name)}" if department else ""
        number = int(self.repo.next_sub_task_code(rule.organization_id, prefix).rsplit("-", 1)[-1]) if department else 0
        for offset, due_day in enumerate(due):
            occurrence = Task(
                organization_id=rule.organization_id, task_code=rule.task_code,
                sub_task_code=f"{prefix}-{number + offset}" if department else None,
                department_id=department_id, project_name=rule.project_name,
                department=department.name if department else "",
                task_name=rule.task_name, task_details=rule.task_details,
                assigned_to_employee_id=rule.assigned_to_employee_id,
                assigned_by_user_id=rule.created_by_user_id, created_by_user_id=rule.created_by_user_id,
                reporter_user_id=rule.reporter_user_id or rule.created_by_user_id,
                priority=rule.priority, start_date=due_day, assigned_date=due_day if employee else None, due_date=due_day,
                allotted_time=rule.allotted_time, status=TaskStatus.NOT_STARTED, recurring_source_id=rule.id,
                generated_for_date=due_day,
                department_request_status="pending" if needs_department_approval else "not_requested",
            )
            self.db.add(occurrence)
            self.db.flush()
            if needs_department_approval and due_day >= today:  # a day already gone needs nobody's approval
                self._route_department_request(occurrence)

    def recurring_history(self, definition_id: uuid.UUID) -> list[TaskResponse]:
        """Every day of one recurring task, newest first (HRMS history). Anyone who may see one of its
        occurrences, such as an employee it was once assigned to, sees the whole series."""
        self.sync_recurring()
        rows, _ = self.repo.list_where(
            self.organization_id, [Task.recurring_source_id == definition_id], limit=2000)
        if not any(self._can_view(row[0]) for row in rows):
            raise NotFoundError("Recurring task history not found.")
        return sorted(self._responses_from_rows(rows), key=lambda r: r.generated_for_date or date.min, reverse=True)

    def _can_view(self, task: Task) -> bool:
        try:
            self._assert_can_view(task)
        except NotFoundError:
            return False
        return True

    def update(self, task_id: uuid.UUID, data: TaskUpdate) -> TaskResponse:
        """HRMS edit rules: completed tasks are locked; only the creator edits details; an assignee may only
        change their own status; the receiving lead (or an admin) may only change the assignee of a pending
        cross-department request."""
        task = self._get_or_404(task_id)
        if task.status in _CLOSED:
            raise ConflictError("Completed tasks are locked and cannot be edited.")
        is_creator = self._is_creator(task)
        me = self.user.employee
        assignment = self._requested_assignment(task, data.assignment_id)
        if assignment is not None and not is_creator and not (me and assignment.employee_id == me.id):
            raise ForbiddenError("You can only update your own task assignment.")
        if data.status in RECURRING_OUTCOMES:
            raise BusinessRuleError("Missed, expired and rejected are set by the recurring schedule or a review.")
        fields = data.model_fields_set - {"assignment_id"}
        status_only = fields == {"status"}
        is_assignee = bool(me and (task.assigned_to_employee_id == me.id or self._assignment_for(task, me.id)))
        if assignment is None and status_only and not is_creator and me is not None:
            assignment = self._assignment_for(task, me.id)

        cross_department = self._is_cross_department(task)
        own_department = self._own_department_id()
        receiving_lead = self._is_admin() or (self._is_tl() and task.department_id == own_department)
        if cross_department and receiving_lead and task.department_request_status in ("pending", "approved") and not is_creator:
            # The receiving department may only choose who in that department does the work.
            if fields != {"assigned_to_employee_id"} or data.assigned_to_employee_id is None:
                raise ForbiddenError("Receiving team leads may only change the assignee of a department request.")
            target = self._active_employee(data.assigned_to_employee_id)
            if target.department_id != task.department_id:
                raise BusinessRuleError("Choose an active employee from the task department.")
            if target.id != task.assigned_to_employee_id:
                self._close_task_clock(task)
                task.assigned_to_employee_id = target.id
                if task.status != TaskStatus.NOT_STARTED and task.department_request_status == "approved":
                    task.status = TaskStatus.NOT_STARTED
                if task.recurring_source_id is not None:
                    rule = self.db.get(RecurringTaskDefinition, task.recurring_source_id)
                    if rule is not None:
                        rule.assigned_to_employee_id = target.id
                        for later in self.db.scalars(select(Task).where(
                            Task.recurring_source_id == rule.id, Task.id != task.id,
                            Task.status == TaskStatus.NOT_STARTED, Task.generated_for_date >= self._org_today(),
                        )):
                            later.assigned_to_employee_id = target.id
                self._log(task, TaskActivityAction.ASSIGNED, note=f"Assigned to {target.employee_code}")
                if task.department_request_status == "approved":
                    self._notify(target.user_id, "Task reassigned to you", f"You were assigned '{task.task_name}'.",
                                 NotificationEventType.TASK_ASSIGNED, f"/me/tasks?tab=external&task={task.id}")
            self.db.commit()
            self.db.refresh(task)
            return self._response_from_task(task)

        if not is_creator and not (status_only and is_assignee):
            raise ForbiddenError("Only the task creator can edit its details.")

        assignee_changed = False
        if "assigned_to_employee_id" in fields and data.assigned_to_employee_id != task.assigned_to_employee_id:
            employee = self._resolve_assignee(data.assigned_to_employee_id) if data.assigned_to_employee_id else None
            assignee_changed = True
            task.assigned_to_employee_id = employee.id if employee else None
            if employee:
                task.department_id = employee.department_id
                task.assigned_date = task.assigned_date or clock.utcnow().date()
            department = self.db.get(Department, task.department_id) if task.department_id else None
            task.department = department.name if department else ""
            if task.inter_team_workflow_id is None:  # an inter-team step keeps its own IT-n number
                task.sub_task_code = (
                    self.repo.next_sub_task_code(self.organization_id, f"{'R' if task.recurring_source_id else 'N'}{get_department_prefix(department.name)}")
                    if department else None
                )

        if "department_id" in fields and task.assigned_to_employee_id is None:
            department = self._department(data.department_id)
            task.department_id = data.department_id
            task.department = department.name if department else ""
            task.sub_task_code = (
                self.repo.next_sub_task_code(self.organization_id, f"{'R' if task.recurring_source_id else 'N'}{get_department_prefix(department.name)}")
                if department else None
            )

        if "reporter_user_id" in fields:
            reporter = self._resolve_reporter(data.reporter_user_id)
            task.reporter_user_id = reporter.id if reporter else None

        for field in ("task_name", "project_name", "task_details", "priority"):
            value = getattr(data, field)
            if value is not None:
                setattr(task, field, value)
        for field in ("start_date", "due_date", "due_time"):
            if field in fields:
                setattr(task, field, getattr(data, field))
        if data.allotted_time is not None:
            task.allotted_time = Decimal(str(data.allotted_time))

        if assignee_changed:
            # A new assignee starts fresh: stop any running clock and reset the workflow status.
            self._close_task_clock(task)
            task.status = TaskStatus.NOT_STARTED
            if self._is_cross_department(task):
                task.department_request_status = "pending" if task.assigned_to_employee_id else "not_requested"
                task.department_request_decided_by_user_id = None
                task.department_request_decided_at = None
                if task.assigned_to_employee_id:
                    self.db.flush()
                    department = self.db.get(Department, task.department_id) if task.department_id else None
                    self._log(task, TaskActivityAction.DEPARTMENT_REQUEST_SENT,
                              note=f"Department approval requested from {department.name if department else 'receiving department'}")
                    self._route_department_request(task)
            elif task.assigned_to_employee_id:
                assignee = self.db.get(Employee, task.assigned_to_employee_id)
                self._notify(assignee.user_id if assignee else None, "Task reassigned to you",
                             f"You were assigned '{task.task_name}'.", NotificationEventType.TASK_ASSIGNED,
                             f"{self._tasks_url(assignee.user_id if assignee else None)}?task={task.id}")

        assignments = self._assignments(task)
        if data.status is not None and assignments:
            targets = [assignment] if assignment is not None and not is_creator else assignments
            previous = task.status
            for target in targets:
                if target.status in (TaskStatus.IN_PROGRESS, TaskStatus.PAUSED) and data.status != target.status:
                    self._close_task_clock(task, employee_id=target.employee_id)
                    self._recalc_assignment(task, target)
                target.status = data.status
                if data.status == TaskStatus.NOT_STARTED:
                    target.task_sheet_link = ""
                    target.employee_remarks = ""
                    target.submitted_date = None
                    target.quality_of_task = None
                    target.rating = None
                    target.reviewer_remarks = ""
                    target.reviewed_date = None
                    target.reviewed_by_user_id = None
            self._sync_assignment_status(task)
            self._log(task, TaskActivityAction.EDITED, from_status=previous, to_status=task.status)
        elif data.status is not None and data.status != task.status and not assignee_changed:
            previous = task.status
            if previous in (TaskStatus.IN_PROGRESS, TaskStatus.PAUSED):
                # Leaving a worked state stops its clock, or the timer would run on and block other tasks.
                self._close_task_clock(task)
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
            self._log(task, TaskActivityAction.ASSIGNED if assignee_changed else TaskActivityAction.EDITED)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def _close_task_clock(self, task: Task, *, employee_id: uuid.UUID | None = None) -> None:
        now = clock.utcnow()
        self.timer.close_open_sessions_for_task(self.organization_id, task.id, now, employee_id=employee_id)
        self.timer.close_open_pauses_for_task(self.organization_id, task.id, now, employee_id=employee_id)
        if employee_id is None:
            self._recalc(task)

    # ---- listing --------------------------------------------------------------------
    def list_for_review(
        self, offset: int, limit: int, statuses: Sequence[TaskStatus] | None = None, recurring: bool | None = None,
        unassigned_only: bool = False,
    ) -> tuple[list[TaskResponse], int]:
        if recurring is not False:
            self.sync_recurring()
        department_id: uuid.UUID | None = None
        created_by_department_scope: uuid.UUID | None = None
        if self.user.role == UserRole.TEAM_LEAD:
            own_department = self.user.employee.department_id if self.user.employee else None
            if own_department is None:
                return [], 0
            department_id = own_department
            created_by_department_scope = own_department
            rows, total = self.repo.list(
                self.organization_id, department_id=department_id, created_by_department_scope=created_by_department_scope,
                reporter_user_id=self.user.id,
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
        bucket: str = "all",
        latest_per_series: bool = False,
    ) -> tuple[list[TaskResponse], int]:
        """One project's tasks for the board. Role-scoped like the task list: ADMIN/SUPER_ADMIN
        see any department; a MANAGER only their own (any other department -> empty)."""
        reports_to_user_id = None
        created_by_department_scope = None
        team_lead_scope = self._team_lead_board_scope(department_id)
        if self.user.role == UserRole.TEAM_LEAD and team_lead_scope is None:
            return [], 0
        if recurring is not False:
            self.sync_recurring()
        is_assignment_bucket = bucket in ("review", "completed")
        rows, total = self.repo.list_project(
            self.organization_id,
            department_id=department_id,
            project_name=project_name,
            reports_to_user_id=reports_to_user_id,
            created_by_department_scope=created_by_department_scope,
            team_lead_scope=team_lead_scope,
            recurring=recurring,
            all_projects=all_projects,
            unassigned_only=unassigned_only,
            latest_per_series=latest_per_series and recurring is True,
            statuses=statuses,
            offset=0 if is_assignment_bucket else offset,
            limit=2000 if is_assignment_bucket else limit,
        )
        responses = self._responses_from_rows(rows)
        if not is_assignment_bucket:
            return responses, total

        expanded: list[TaskResponse] = []
        for task in responses:
            if not task.assignees:
                expanded.append(task)
                continue
            if bucket == "completed":
                expanded.extend(self.assignment_row(task, assignee) for assignee in task.assignees
                                if assignee.status == TaskStatus.COMPLETED)
                continue
            # HRMS exposes each submitted answer for review only once every assignee has
            # submitted or completed their own share.
            if all(assignee.status in _READY for assignee in task.assignees):
                expanded.extend(self.assignment_row(task, assignee) for assignee in task.assignees
                                if assignee.status in _REVIEWABLE)
        return expanded[offset:offset + limit], len(expanded)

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
        team_lead_scope = self._team_lead_board_scope(department_id)
        if self.user.role == UserRole.TEAM_LEAD and team_lead_scope is None:
            return [], 0
        if recurring is not False:
            self.sync_recurring()
        rows, total = self.repo.list_department(
            self.organization_id, department_id=department_id, reports_to_user_id=reports_to_user_id,
            created_by_department_scope=created_by_department_scope, team_lead_scope=team_lead_scope,
            statuses=statuses, offset=offset, limit=limit, recurring=recurring,
        )
        return self._responses_from_rows(rows), total

    def list_mine(
        self, offset: int, limit: int, statuses: Sequence[TaskStatus] | None = None, recurring: bool | None = None
    ) -> tuple[list[TaskResponse], int]:
        """The personal workload (HRMS mine scope): own tasks plus one row per own share of a shared task.
        Cross-department requests join it only once approved, and approved ones live in the External tab."""
        employee = self._my_employee()
        if recurring is not False:
            self.sync_recurring()
        conditions = [
            Task.assigned_to_employee_id == employee.id,
            Task.inter_team_workflow_id.is_(None),
            ~(cross_department_clause() & Task.department_request_status.in_(("pending", "rejected", "approved"))),
        ]
        if statuses:
            conditions.append(Task.status.in_(list(statuses)))
        if recurring is not None:
            conditions.append(Task.recurring_source_id.is_not(None) if recurring else Task.recurring_source_id.is_(None))
        rows, _ = self.repo.list_where(self.organization_id, conditions, personal_order=True, limit=2000)
        items = self._responses_from_rows(rows)
        if not recurring:
            items.extend(self._my_assignment_rows(employee, statuses))
        items.sort(key=lambda r: (r.due_date or date.max, r.due_time is None, r.due_time or clock.utcnow().time(), r.created_at))
        return items[offset:offset + limit], len(items)

    def _my_assignment_rows(self, employee: Employee, statuses: Sequence[TaskStatus] | None) -> list[TaskResponse]:
        stmt = select(TaskAssignment.task_id).where(
            TaskAssignment.organization_id == self.organization_id, TaskAssignment.employee_id == employee.id,
        )
        if statuses:
            stmt = stmt.where(TaskAssignment.status.in_(list(statuses)))
        task_ids = list(self.db.scalars(stmt))
        if not task_ids:
            return []
        rows, _ = self.repo.list_where(self.organization_id, [
            Task.id.in_(task_ids), Task.recurring_source_id.is_(None), Task.department_request_status != "pending",
        ], limit=2000)
        result = []
        for response in self._responses_from_rows(rows):
            info = next((a for a in response.assignees if a.employee_id == employee.id), None)
            if info is not None:
                result.append(self.assignment_row(response, info))
        return result

    def _assert_can_view(self, task: Task) -> None:
        if self._is_admin():
            return
        employee = self.user.employee
        if employee is not None and (
            task.assigned_to_employee_id == employee.id or self._assignment_for(task, employee.id) is not None
        ):
            return
        if self.user.id in (task.created_by_user_id, task.reporter_user_id):
            return
        if task.inter_team_workflow_id is not None:
            workflow = self.db.get(InterTeamWorkflow, task.inter_team_workflow_id)
            if workflow is not None and workflow.created_by_user_id == self.user.id:
                return
        if self.user.role == UserRole.TEAM_LEAD:
            own_department = self._own_department_id()
            creator_role, creator_department = self._creator_info(task.created_by_user_id)
            assignee = self.db.get(Employee, task.assigned_to_employee_id) if task.assigned_to_employee_id else None
            if (
                task.department_id == own_department
                or (assignee is not None and assignee.reports_to_user_id == self.user.id)
                or (task.department_id is not None and creator_department == task.department_id)
                or (task.department_id is not None and creator_role in ADMIN_ROLES)
            ):
                return
        raise NotFoundError("Task not found")

    def get_one(self, task_id: uuid.UUID) -> TaskResponse:
        task = self._get_or_404(task_id)
        self._assert_can_view(task)
        return self._response_from_task(task)

    # ---- employee: work the task ----------------------------------------------------
    def start(self, task_id: uuid.UUID) -> TaskResponse:
        task = self._get_or_404(task_id)
        employee, assignment = self._worker_context(task, "starting")
        current = assignment.status if assignment else task.status
        if current not in (TaskStatus.NOT_STARTED, TaskStatus.REWORK_NEEDED):
            raise BusinessRuleError("This task has already been started. Use Resume instead.")
        self._open_timer(task, employee, is_rework=current == TaskStatus.REWORK_NEEDED)
        if assignment is not None:
            assignment.status = TaskStatus.IN_PROGRESS
            self._sync_assignment_status(task)
        else:
            task.status = TaskStatus.IN_PROGRESS
        self._log(task, TaskActivityAction.STARTED, from_status=current, to_status=TaskStatus.IN_PROGRESS)
        self.db.commit()
        self.db.refresh(task)
        return self._worker_response(task, employee)

    def _worker_response(self, task: Task, employee: Employee) -> TaskResponse:
        """The task as its worker sees it: their own share when it is a shared task."""
        response = self._response_from_task(task)
        info = next((a for a in response.assignees if a.employee_id == employee.id), None)
        return self.assignment_row(response, info) if info is not None else response

    def submit(self, task_id: uuid.UUID, data: TaskSubmit) -> TaskResponse:
        task = self._get_or_404(task_id)
        employee, assignment = self._worker_context(task, "submitting")
        current = assignment.status if assignment else task.status
        if current not in (
            TaskStatus.IN_PROGRESS, TaskStatus.PAUSED, TaskStatus.NOT_STARTED, TaskStatus.REWORK_NEEDED,
            TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED,
        ):
            raise BusinessRuleError("This task must be in progress or paused to submit it.")
        if assignment is not None and current in _REVIEWABLE:
            raise ConflictError("Your part of this task is already submitted and waiting for review.")
        link = (data.task_sheet_link or "").strip()
        remarks = (data.employee_remarks or "").strip()
        if link:
            parsed = urlparse(link)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                raise BusinessRuleError("Enter a valid link starting with http:// or https://")
        if not link and not remarks and not self.attachments.has_submission_files(self.organization_id, task.id):
            raise BusinessRuleError("Add a work link, remarks, or an attachment before submitting")
        now = clock.utcnow()
        self.timer.close_open_sessions_for_task(self.organization_id, task.id, now, employee_id=employee.id)
        self.timer.close_open_pauses_for_task(self.organization_id, task.id, now, employee_id=employee.id)
        resubmission = current in (TaskStatus.REWORK_NEEDED, TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED)
        if assignment is not None:
            resubmission = resubmission or assignment.rework_count > 0
            assignment.task_sheet_link = link
            assignment.employee_remarks = remarks
            assignment.submitted_date = now
            assignment.status = TaskStatus.RESUBMITTED if resubmission else TaskStatus.SUBMITTED
            self._recalc_assignment(task, assignment)
            self._recalc(task)
            self._sync_assignment_status(task)
            new_status = assignment.status
        else:
            resubmission = resubmission or task.rework_count > 0
            task.task_sheet_link = link
            task.employee_remarks = remarks
            task.submitted_date = now
            task.status = TaskStatus.RESUBMITTED if resubmission else TaskStatus.SUBMITTED
            self._recalc(task)
            new_status = task.status
        self._log(task, TaskActivityAction.SUBMITTED, from_status=current, to_status=new_status)

        reviewer_id = task.reporter_user_id or task.assigned_by_user_id or task.created_by_user_id
        ready = assignment is None or all(a.status in _READY for a in self._assignments(task))
        if task.inter_team_workflow_id is not None:
            workflow = interteam.step_submitted(self.db, task)
            reviewer_id = workflow.created_by_user_id
            ready = workflow.status == InterTeamStatus.SUBMITTED
            next_step = self.db.scalar(select(Task).where(
                Task.inter_team_workflow_id == workflow.id, Task.inter_team_is_active.is_(True)))
            if next_step is not None and next_step.assigned_to_employee_id:
                worker = self.db.get(Employee, next_step.assigned_to_employee_id)
                self._notify(worker.user_id if worker else None, "Inter-Team Series Ready",
                             f"Series {next_step.inter_team_sequence} of {workflow.workflow_code} ({workflow.project_name}) is ready: {next_step.task_name}.",
                             NotificationEventType.TASK_ASSIGNED, f"/me/tasks?mode=interteam&tab=list&task={next_step.id}")
        reviewers = [reviewer_id] if reviewer_id else self.db.scalars(select(User.id).where(
            User.organization_id == self.organization_id, User.is_active.is_(True), User.role.in_(ADMIN_ROLES))).all()
        for reviewer_id in reviewers if ready else ():
            self._notify(reviewer_id, "Task submitted for review", f"'{task.task_name}' was submitted for review.",
                         NotificationEventType.TASK_SUBMITTED, f"{self._tasks_url(reviewer_id)}?tab=review&task={task.id}")
        self.db.commit()
        self.db.refresh(task)
        return self._worker_response(task, employee)

    # ---- timer: pause / resume / totals ---------------------------------------------
    def _open_timer(self, task: Task, employee: Employee, *, is_rework: bool) -> None:
        now = clock.utcnow()
        # Serialise timer starts per person so two quick clicks cannot open two timers.
        self.db.execute(select(Employee.id).where(Employee.id == employee.id).with_for_update())
        other = self.timer.open_session_for_employee(
            self.organization_id, employee.id, exclude_task_id=task.id
        )
        if other is not None:
            raise ConflictError("You already have a timer running on another task. Pause or submit it first.")
        # Clean up any orphaned open session / pause of this person on this task before opening a new one.
        self.timer.close_open_sessions_for_task(self.organization_id, task.id, now, employee_id=employee.id)
        self.timer.close_open_pauses_for_task(self.organization_id, task.id, now, employee_id=employee.id)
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

    def _recalc_assignment(self, task: Task, assignment: TaskAssignment) -> None:
        seconds = self.timer.sum_closed_seconds(self.organization_id, task.id, employee_id=assignment.employee_id)
        assignment.total_time_taken = (Decimal(seconds) / Decimal(3600)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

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
        employee, assignment = self._worker_context(task, "pausing")
        current = assignment.status if assignment else task.status
        if current != TaskStatus.IN_PROGRESS:
            raise BusinessRuleError("Only an in-progress task can be paused")
        now = clock.utcnow()
        session = self.timer.open_session_for_task(self.organization_id, task.id, employee_id=employee.id)
        if session is not None:
            self.timer.close_session(session, now)
        self.timer.close_open_pauses_for_task(self.organization_id, task.id, now, employee_id=employee.id)
        reason, minutes = self._derive_break(data)
        self.timer.add(
            TaskPauseLog(
                organization_id=self.organization_id, task_id=task.id, employee_id=employee.id,
                pause_type=data.pause_type, break_option=data.break_option,
                break_duration_minutes=minutes, reason=reason, start_time=now,
            )
        )
        self._recalc(task)
        if assignment is not None:
            assignment.status = TaskStatus.PAUSED
            self._recalc_assignment(task, assignment)
            self._sync_assignment_status(task)
        else:
            task.status = TaskStatus.PAUSED
        self._log(task, TaskActivityAction.PAUSED, from_status=TaskStatus.IN_PROGRESS, to_status=TaskStatus.PAUSED, note=reason)
        self.db.commit()
        self.db.refresh(task)
        return self._worker_response(task, employee)

    def resume(self, task_id: uuid.UUID) -> TaskResponse:
        task = self._get_or_404(task_id)
        employee, assignment = self._worker_context(task, "resuming")
        current = assignment.status if assignment else task.status
        if current not in (TaskStatus.PAUSED, TaskStatus.REWORK_NEEDED, TaskStatus.IN_PROGRESS):
            raise BusinessRuleError("This task isn't paused or in progress, so it can't be resumed.")
        if current == TaskStatus.IN_PROGRESS and self.timer.open_session_for_task(
            self.organization_id, task.id, employee_id=employee.id
        ):
            raise ConflictError("This task's timer is already running")
        self._open_timer(task, employee, is_rework=current == TaskStatus.REWORK_NEEDED)
        if assignment is not None:
            assignment.status = TaskStatus.IN_PROGRESS
            self._sync_assignment_status(task)
        else:
            task.status = TaskStatus.IN_PROGRESS
        self._log(task, TaskActivityAction.RESUMED, from_status=current, to_status=TaskStatus.IN_PROGRESS)
        self.db.commit()
        self.db.refresh(task)
        return self._worker_response(task, employee)

    def active_session(self) -> ActiveSessionResponse:
        employee = self._my_employee()
        self.sync_recurring()  # yesterday's recurring timer stopped at midnight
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
    def _review_target(self, task: Task, assignment_id: uuid.UUID | None) -> TaskAssignment | None:
        assignment = self._requested_assignment(task, assignment_id)
        self._assert_can_review(task, assignment)
        if assignment is not None:
            if assignment.status not in _REVIEWABLE:
                raise ConflictError("This assignee's work is not waiting for review.")
        elif self._assignments(task) or task.status not in _REVIEWABLE:
            raise ConflictError("Only submitted or resubmitted tasks can be reviewed.")
        if task.inter_team_workflow_id is not None:
            workflow = self.db.get(InterTeamWorkflow, task.inter_team_workflow_id)
            if workflow is None or workflow.status != InterTeamStatus.SUBMITTED:
                raise ConflictError("The workflow is not ready for review until every series is submitted.")
        return assignment

    def _review_response(self, task: Task, assignment: TaskAssignment | None) -> TaskResponse:
        response = self._response_from_task(task)
        if assignment is None:
            return response
        info = next((a for a in response.assignees if a.assignment_id == assignment.id), None)
        return self.assignment_row(response, info) if info is not None else response

    def approve(self, task_id: uuid.UUID, data: TaskApprove) -> TaskResponse:
        task = self._get_or_404(task_id)
        assignment = self._review_target(task, data.assignment_id)
        now = clock.utcnow()
        if assignment is not None:
            previous = assignment.status
            assignment.status = TaskStatus.COMPLETED
            assignment.quality_of_task = data.quality_of_task
            assignment.rating = data.rating
            assignment.reviewer_remarks = data.admin_remarks or ""
            assignment.reviewed_date = now
            assignment.reviewed_by_user_id = self.user.id
            self._sync_assignment_status(task)
            if task.status == TaskStatus.COMPLETED:
                task.reviewed_date = now
                task.reviewed_by_user_id = self.user.id
            worker = self.db.get(Employee, assignment.employee_id)
        else:
            previous = task.status
            task.status = TaskStatus.COMPLETED
            task.quality_of_task = data.quality_of_task
            task.rating = data.rating
            task.admin_remarks = data.admin_remarks or ""
            task.reviewed_date = now
            task.reviewed_by_user_id = self.user.id
            worker = self.db.get(Employee, task.assigned_to_employee_id) if task.assigned_to_employee_id else None
        if task.inter_team_workflow_id is not None:
            final_task = interteam.step_approved(self.db, task)
            if final_task is not None:
                self._notify_adops_final_ready(final_task)
        self._log(task, TaskActivityAction.APPROVED, from_status=previous, to_status=TaskStatus.COMPLETED,
                  note=f"Quality {data.quality_of_task}" + (f", {data.rating}/5" if data.rating else ""))
        rated = f" with rating {data.rating}/5" if data.rating else ""
        self._notify(worker.user_id if worker else None, "Task Reviewed and Completed",
                     f"Your task '{task.task_name}' was approved by {self.user.full_name or self.user.email}{rated}.",
                     NotificationEventType.TASK_APPROVED, f"/me/tasks?tab=completed&task={task.id}")
        self.db.commit()
        self.db.refresh(task)
        return self._review_response(task, assignment)

    def _notify_adops_final_ready(self, final_task: Task) -> None:
        workflow = self.db.get(InterTeamWorkflow, final_task.inter_team_workflow_id)
        flow = self.db.get(AdopsFlow, workflow.adops_flow_id)
        self._notify(self._assignee_user_id(final_task), "Adops Final Task Ready",
                     f"All projects in {flow.flow_code} are approved. "
                     f"Your final task is ready: {final_task.task_name}.",
                     NotificationEventType.TASK_ASSIGNED, f"/me/tasks?mode=interteam&tab=list&task={final_task.id}")

    def request_rework(self, task_id: uuid.UUID, data: TaskRework) -> TaskResponse:
        task = self._get_or_404(task_id)
        assignment = self._review_target(task, data.assignment_id)
        now = clock.utcnow()
        remarks = data.admin_remarks or ""
        if assignment is not None:
            previous = assignment.status
            assignment.status = TaskStatus.REWORK_NEEDED
            assignment.rework_count += 1
            assignment.reviewer_remarks = remarks
            assignment.reviewed_date = now
            assignment.reviewed_by_user_id = self.user.id
            self._sync_assignment_status(task)
            worker = self.db.get(Employee, assignment.employee_id)
        else:
            previous = task.status
            task.status = TaskStatus.REWORK_NEEDED
            task.rework_count += 1
            task.admin_remarks = remarks
            task.reviewed_date = now
            task.reviewed_by_user_id = self.user.id
            worker = self.db.get(Employee, task.assigned_to_employee_id) if task.assigned_to_employee_id else None
        if task.inter_team_workflow_id is not None:
            interteam.step_sent_to_rework(self.db, task)
        self._log(task, TaskActivityAction.REWORK_REQUESTED, from_status=previous, to_status=TaskStatus.REWORK_NEEDED, note=remarks)
        self._notify(worker.user_id if worker else None, "Task moved to rework",
                     f"Task '{task.task_name}' was moved to rework by {self.user.full_name or self.user.email}. "
                     f"Reason: {remarks or 'Revision needed.'}",
                     NotificationEventType.TASK_REWORK, f"/me/tasks?tab=list&task={task.id}")
        self.db.commit()
        self.db.refresh(task)
        return self._review_response(task, assignment)

    def reject_recurring(self, task_id: uuid.UUID, data: RecurringTaskReject) -> TaskResponse:
        """HRMS: close one submitted recurring day for good, without sending it back for rework."""
        task = self._get_or_404(task_id)
        if task.recurring_source_id is None:
            raise NotFoundError("Recurring task not found")
        self._assert_can_review(task)
        if self._assignments(task):
            raise BusinessRuleError("Recurring occurrences cannot use shared assignments.")
        if task.status not in _REVIEWABLE:
            raise ConflictError("Only submitted recurring occurrences can be rejected.")
        previous = task.status
        task.status = TaskStatus.REJECTED
        task.admin_remarks = data.admin_remarks
        task.reviewed_date = clock.utcnow()
        task.reviewed_by_user_id = self.user.id
        self._log(task, TaskActivityAction.REJECTED, from_status=previous, to_status=TaskStatus.REJECTED,
                  note=data.admin_remarks)
        self._notify(self._assignee_user_id(task), "Recurring Task Rejected",
                     f"Your recurring task '{task.task_name}' for {task.generated_for_date} was rejected by "
                     f"{self.user.full_name or self.user.email}. Reason: {data.admin_remarks}",
                     NotificationEventType.TASK_REWORK, f"/me/tasks?mode=recurring&tab=completed&task={task.id}")
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    # ---- admin / manager: hold / cancel ---------------------------------------------
    def _assert_admin(self, message: str) -> None:
        if not self._is_admin():
            raise ForbiddenError(message)

    def hold(self, task_id: uuid.UUID) -> TaskResponse:
        """HRMS: only admins (and managers) put tasks on hold; any running clock stops first."""
        self._assert_admin("Only admins and managers can put a task on hold.")
        task = self._get_or_404(task_id)
        if task.status in (*_CLOSED, TaskStatus.ON_HOLD):
            raise BusinessRuleError("This task can't be put on hold from its current status.")
        previous = task.status
        self._close_task_clock(task)
        task.status_before_hold = previous
        task.status = TaskStatus.ON_HOLD
        self._log(task, TaskActivityAction.HOLD, from_status=previous, to_status=task.status)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def release_hold(self, task_id: uuid.UUID) -> TaskResponse:
        self._assert_admin("Only admins and managers can release a hold.")
        task = self._get_or_404(task_id)
        if task.status != TaskStatus.ON_HOLD:
            raise ConflictError("This task is not on hold")
        restored = task.status_before_hold or TaskStatus.NOT_STARTED
        if restored == TaskStatus.IN_PROGRESS:
            # The clock was stopped when the task was held, so it comes back paused.
            restored = TaskStatus.PAUSED
        task.status = restored
        task.status_before_hold = None
        self._log(task, TaskActivityAction.RELEASED_HOLD, from_status=TaskStatus.ON_HOLD, to_status=restored)
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def cancel(self, task_id: uuid.UUID, data: TaskCancel) -> TaskResponse:
        self._assert_admin("Only admins and managers can cancel a task.")
        task = self._get_or_404(task_id)
        if task.status in _CLOSED:
            raise BusinessRuleError("This task can't be cancelled from its current status.")
        previous = task.status
        self._close_task_clock(task)
        task.status = TaskStatus.CANCELLED
        task.cancel_reason = data.cancel_reason or ""
        self._log(task, TaskActivityAction.CANCELLED, from_status=previous, to_status=task.status,
                  note=data.cancel_reason or "")
        self.db.commit()
        self.db.refresh(task)
        return self._response_from_task(task)

    def _has_logged_time(self, task_id: uuid.UUID) -> bool:
        return self.db.scalar(select(TimerSession.id).where(
            TimerSession.organization_id == self.organization_id, TimerSession.task_id == task_id,
        ).limit(1)) is not None

    def delete(self, task_id: uuid.UUID) -> None:
        """Only the person who created a task may delete it (HRMS). Deleting a recurring occurrence deletes
        its schedule and the schedule's occurrences, so the generator cannot recreate them. Trakora keeps one
        extra safeguard: a task with logged time is never deleted (cancel it instead), so time reports keep
        their history; worked occurrences of a deleted schedule stay as recurring history."""
        task = self._get_or_404(task_id)
        if not self._is_creator(task):
            raise ForbiddenError("Only the person who created this task can delete it.")
        if task.recurring_source_id is not None:
            lock_recurring(self.db, self.organization_id)
            rule = self.db.get(RecurringTaskDefinition, task.recurring_source_id)
            if rule.deleted_at is not None:
                raise ConflictError("This recurring task is already deleted. Days with logged time stay as history.")
            occurrences = self.db.scalars(select(Task).where(Task.recurring_source_id == rule.id)).all()
            worked = [o for o in occurrences if self._has_logged_time(o.id)]
            for occurrence in occurrences:
                if occurrence not in worked:
                    self.db.delete(occurrence)
            self.db.flush()
            if worked:
                rule.is_active = False
                rule.deleted_at = clock.utcnow()
            else:
                self.db.delete(rule)
            self.db.commit()
            return
        if self._has_logged_time(task.id):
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
        if self._is_admin():
            rows = self.corrections.list(self.organization_id, status=status)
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
