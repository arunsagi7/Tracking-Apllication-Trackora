"""Project catalog and task request workflows ported from HRMS into Trackora."""

import base64
import binascii
import uuid

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.task import RecurringTaskDefinition, Task, TaskStatus
from app.models.task_timer import TimerSession
from app.models.task_collaboration import (
    TaskProject,
    TaskProjectMode,
    TaskRequest,
    TaskRequestAttachment,
    TaskRequestAttachmentKind,
    TaskRequestRound,
    TaskRequestStatus,
)
from app.models.user import User
from app.models.notification import Notification, NotificationEventType
from app.models.task_activity import TaskActivityAction, TaskActivityLog
from app.schemas.task import (
    TaskProjectCreate,
    TaskProjectResponse,
    TaskRequestAttachmentCreate,
    TaskRequestAttachmentResponse,
    TaskRequestCreate,
    TaskRequestDecision,
    TaskRequestRecipient,
    TaskRequestResponseInput,
    TaskRequestResponseModel,
    TaskRequestRoundCreate,
    TaskRequestRoundResponse,
)
from app.models.task_assignment import TaskAssignment

MAX_REQUEST_FILE_BYTES = 10 * 1024 * 1024


class TaskCollaborationService:
    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id

    def _audit(self, task: Task, action: TaskActivityAction, note: str = "") -> None:
        now = clock.utcnow()
        task.last_activity = now
        self.db.add(TaskActivityLog(
            organization_id=self.organization_id, task_id=task.id, actor_user_id=self.user.id,
            action=action, note=note, created_at=now,
        ))

    def _notify(self, recipient_id: uuid.UUID | None, title: str, message: str, url: str) -> None:
        if recipient_id is None or recipient_id == self.user.id:
            return
        self.db.add(Notification(
            organization_id=self.organization_id, recipient_user_id=recipient_id,
            sender_name=self.user.full_name or self.user.email, title=title, message=message,
            event_type=NotificationEventType.TASK_ASSIGNED, action_url=url,
        ))

    def _request_url(self, user_id: uuid.UUID, tab: str = "external", bucket: str = "pending") -> str:
        """HRMS: the recipient lands on External Request, the requester on My Request."""
        user = self.db.get(User, user_id)
        base = "/tasks/requests" if user and user.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER) else "/me/task-requests"
        return f"{base}?tab={tab}&bucket={bucket}"

    def _request_recipients(self, request: TaskRequest) -> set[uuid.UUID]:
        recipients: set[uuid.UUID] = set()
        if request.recipient_user_id:
            recipients.add(request.recipient_user_id)
        if request.recipient_employee_id:
            employee = self.db.get(Employee, request.recipient_employee_id)
            if employee and employee.user_id:
                recipients.add(employee.user_id)
        if request.recipient_department_id:
            recipients.update(self.db.scalars(select(Employee.user_id).where(
                Employee.organization_id == self.organization_id,
                Employee.department_id == request.recipient_department_id,
                Employee.user_id.is_not(None),
            )).all())
            recipients.update(self.db.scalars(select(User.id).where(
                User.organization_id == self.organization_id,
                User.role.in_((UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER)),
                User.is_active.is_(True),
            )).all())
        return recipients

    def _department(self, department_id: uuid.UUID | None) -> Department | None:
        if department_id is None:
            return None
        dept = self.db.get(Department, department_id)
        if dept is None or dept.organization_id != self.organization_id:
            raise NotFoundError("Department not found")
        return dept

    @staticmethod
    def _project_response(project: TaskProject, department: Department | None) -> TaskProjectResponse:
        return TaskProjectResponse(
            id=project.id, project_name=project.project_name, department_id=project.department_id,
            department_name=department.name if department else None, mode=project.mode,
            created_by_user_id=project.created_by_user_id, created_at=project.created_at,
            updated_at=project.updated_at,
        )

    def list_projects(self, *, department_id: uuid.UUID | None = None, mode: TaskProjectMode | None = None) -> list[TaskProjectResponse]:
        stmt = select(TaskProject).where(TaskProject.organization_id == self.organization_id)
        if department_id is not None:
            self._department(department_id)
            stmt = stmt.where(TaskProject.department_id == department_id)
        elif self.user.role == UserRole.TEAM_LEAD:
            employee = self.user.employee
            department_ids = set(self.db.scalars(select(Employee.department_id).where(
                Employee.reports_to_user_id == self.user.id, Employee.department_id.is_not(None)
            )).all())
            if employee and employee.department_id:
                department_ids.add(employee.department_id)
            stmt = stmt.where(TaskProject.department_id.in_(department_ids)) if department_ids else stmt.where(TaskProject.department_id.is_(None))
        elif self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT):
            department_id = self.user.employee.department_id if self.user.employee else None
            stmt = stmt.where(TaskProject.department_id == department_id) if department_id else stmt.where(TaskProject.department_id.is_(None))
        if mode is not None:
            stmt = stmt.where(TaskProject.mode == mode)
        projects = self.db.scalars(stmt.order_by(TaskProject.project_name)).all()
        return [self._project_response(p, self.db.get(Department, p.department_id) if p.department_id else None) for p in projects]

    def create_project(self, data: TaskProjectCreate) -> TaskProjectResponse:
        name = data.project_name.strip()
        if not name:
            raise BusinessRuleError("Project name cannot be blank")
        department_id = data.department_id
        if department_id is None and self.user.role == UserRole.TEAM_LEAD and self.user.employee:
            department_id = self.user.employee.department_id
        dept = self._department(department_id)
        stmt = select(TaskProject).where(
            TaskProject.organization_id == self.organization_id,
            TaskProject.project_name == name,
            TaskProject.mode == data.mode,
        )
        stmt = stmt.where(TaskProject.department_id == dept.id) if dept else stmt.where(TaskProject.department_id.is_(None))
        if self.db.scalar(stmt):
            raise ConflictError("That project already exists for this department and task mode")
        project = TaskProject(
            organization_id=self.organization_id, project_name=name,
            department_id=dept.id if dept else None, mode=data.mode, created_by_user_id=self.user.id,
        )
        self.db.add(project)
        self.db.commit()
        self.db.refresh(project)
        return self._project_response(project, dept)

    def delete_project(self, project_id: uuid.UUID) -> None:
        """HRMS: only the project's creator may delete it, and only while no work has been recorded on its
        tasks. Deleting removes the project's tasks (and, for a recurring project, its schedules)."""
        project = self.db.scalar(select(TaskProject).where(
            TaskProject.id == project_id, TaskProject.organization_id == self.organization_id))
        if project is None:
            raise NotFoundError("Project not found.")
        if project.created_by_user_id != self.user.id and self.user.role != UserRole.SUPER_ADMIN:
            raise ForbiddenError("Only the person who created this project can delete it.")
        recurring = project.mode == TaskProjectMode.RECURRING
        department_filter = (
            Task.department_id == project.department_id if project.department_id else Task.department_id.is_(None)
        )
        tasks = self.db.scalars(select(Task).where(
            Task.organization_id == self.organization_id, Task.project_name == project.project_name, department_filter,
            Task.recurring_source_id.is_not(None) if recurring else Task.recurring_source_id.is_(None),
            Task.inter_team_workflow_id.is_(None),
        ).with_for_update()).all()
        started = {TaskStatus.IN_PROGRESS, TaskStatus.PAUSED, TaskStatus.SUBMITTED, TaskStatus.REWORK_NEEDED,
                   TaskStatus.RESUBMITTED, TaskStatus.COMPLETED}
        task_ids = [t.id for t in tasks]
        has_sessions = bool(task_ids) and self.db.scalar(
            select(TimerSession.id).where(TimerSession.task_id.in_(task_ids)).limit(1)) is not None
        if has_sessions or any(
            t.status in started or (t.total_time_taken or 0) > 0 or t.submitted_date is not None for t in tasks
        ):
            raise ConflictError("This project can't be deleted because work has already been recorded on one or more tasks.")
        for task in tasks:
            self.db.delete(task)
        if recurring:
            rule_department = (
                RecurringTaskDefinition.department_id == project.department_id if project.department_id
                else RecurringTaskDefinition.department_id.is_(None)
            )
            for rule in self.db.scalars(select(RecurringTaskDefinition).where(
                RecurringTaskDefinition.organization_id == self.organization_id,
                RecurringTaskDefinition.project_name == project.project_name, rule_department,
            )).all():
                self.db.flush()
                if self.db.scalar(select(Task.id).where(Task.recurring_source_id == rule.id).limit(1)) is None:
                    self.db.delete(rule)
                else:  # occurrences now in another department still need their schedule
                    rule.is_active = False
                    rule.deleted_at = clock.utcnow()
        self.db.delete(project)
        self.db.commit()

    def _task(self, task_id: uuid.UUID) -> Task:
        task = self.db.scalar(select(Task).where(Task.id == task_id, Task.organization_id == self.organization_id))
        if task is None:
            raise NotFoundError("Task not found")
        self._assert_task_access(task)
        return task

    def _assert_task_access(self, task: Task) -> None:
        role = self.user.role
        if role in (UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER):
            return
        employee = self.user.employee
        if employee and self.db.scalar(select(TaskAssignment.id).where(
            TaskAssignment.task_id == task.id, TaskAssignment.employee_id == employee.id,
        )):
            return
        if role == UserRole.TEAM_LEAD:
            employee = self.db.get(Employee, task.assigned_to_employee_id) if task.assigned_to_employee_id else None
            if (employee and employee.reports_to_user_id == self.user.id) or task.assigned_by_user_id == self.user.id:
                return
        elif self.user.employee and task.assigned_to_employee_id == self.user.employee.id:
            return
        raise NotFoundError("Task not found")

    def _can_receive(self, request: TaskRequest) -> bool:
        if self.user.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER):
            return True
        if request.recipient_user_id == self.user.id:
            return True
        employee = self.user.employee
        if employee and request.recipient_employee_id == employee.id:
            return True
        if request.recipient_department_id:
            if employee and employee.department_id == request.recipient_department_id:
                return True
        return False

    def _is_recipient(self, request: TaskRequest) -> bool:
        """The person the request was sent to (HRMS): only they submit the requirement. Older requests sent to a
        whole department can be answered by anyone in it."""
        if request.recipient_user_id == self.user.id:
            return True
        employee = self.user.employee
        if employee and request.recipient_employee_id == employee.id:
            return True
        return bool(employee and request.recipient_department_id
                    and employee.department_id == request.recipient_department_id)

    def _latest_round(self, request: TaskRequest) -> TaskRequestRound | None:
        return self.db.scalar(select(TaskRequestRound).where(
            TaskRequestRound.task_request_id == request.id
        ).order_by(TaskRequestRound.round_number.desc()).limit(1))

    def _has_response(self, request: TaskRequest, latest: TaskRequestRound | None) -> bool:
        """HRMS: the current round (or the first request when there is none) has text, a submit time or files."""
        files = select(TaskRequestAttachment.id).where(
            TaskRequestAttachment.task_request_id == request.id,
            TaskRequestAttachment.kind == TaskRequestAttachmentKind.RESPONSE,
        )
        if latest is not None:
            return bool(latest.response_content.strip() or latest.responded_at
                        or self.db.scalar(files.where(TaskRequestAttachment.round_id == latest.id).limit(1)))
        return bool(request.response_content.strip() or request.responded_at
                    or self.db.scalar(files.where(TaskRequestAttachment.round_id.is_(None)).limit(1)))

    def _request(self, request_id: uuid.UUID) -> TaskRequest:
        request = self.db.scalar(select(TaskRequest).where(
            TaskRequest.id == request_id, TaskRequest.organization_id == self.organization_id
        ))
        if request is None:
            raise NotFoundError("Task request not found")
        if request.created_by_user_id != self.user.id and not self._can_receive(request):
            raise NotFoundError("Task request not found")
        return request

    @staticmethod
    def _attachment_response(item: TaskRequestAttachment) -> TaskRequestAttachmentResponse:
        return TaskRequestAttachmentResponse(
            id=item.id, task_request_id=item.task_request_id, round_id=item.round_id, kind=item.kind,
            filename=item.filename, content_type=item.content_type, size_bytes=item.size_bytes,
            uploaded_by_user_id=item.uploaded_by_user_id, created_at=item.created_at,
        )

    @staticmethod
    def _round_response(item: TaskRequestRound) -> TaskRequestRoundResponse:
        return TaskRequestRoundResponse(
            id=item.id, task_request_id=item.task_request_id, round_number=item.round_number,
            rework_content=item.rework_content, response_content=item.response_content,
            responded_at=item.responded_at, created_at=item.created_at,
        )

    def _department_name_for_user(self, user: User | None) -> str:
        if user is None:
            return ""
        if user.employee and user.employee.department_id:
            dept = self.db.get(Department, user.employee.department_id)
            if dept:
                return dept.name
        if user.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN):
            return "Admin"
        return ""

    def _request_response(self, request: TaskRequest) -> TaskRequestResponseModel:
        task = self.db.get(Task, request.task_id)
        creator = self.db.get(User, request.created_by_user_id) if request.created_by_user_id else None
        created_by_department = self._department_name_for_user(creator)
        recipient_name = ""
        recipient_department = ""
        if request.recipient_user_id:
            recipient = self.db.get(User, request.recipient_user_id)
            recipient_name = (recipient.full_name or recipient.email) if recipient else ""
            recipient_department = self._department_name_for_user(recipient)
        elif request.recipient_employee_id:
            recipient = self.db.get(Employee, request.recipient_employee_id)
            recipient_name = f"{recipient.first_name} {recipient.last_name or ''}".strip() if recipient else ""
            if recipient and recipient.department_id:
                dept = self.db.get(Department, recipient.department_id)
                recipient_department = dept.name if dept else ""
        elif request.recipient_department_id:
            recipient = self.db.get(Department, request.recipient_department_id)
            recipient_name = recipient.name if recipient else ""
            recipient_department = recipient.name if recipient else ""
        attachments = self.db.scalars(select(TaskRequestAttachment).where(
            TaskRequestAttachment.task_request_id == request.id
        ).order_by(TaskRequestAttachment.created_at)).all()
        rounds = self.db.scalars(select(TaskRequestRound).where(
            TaskRequestRound.task_request_id == request.id
        ).order_by(TaskRequestRound.round_number)).all()
        latest = rounds[-1] if rounds else None
        awaiting = request.decision_status == TaskRequestStatus.PENDING and not self._has_response(request, latest)
        return TaskRequestResponseModel(
            id=request.id, task_id=request.task_id, task_code=task.task_code if task else "",
            sub_task_code=task.sub_task_code if task else None,
            task_name=task.task_name if task else "", created_by_user_id=request.created_by_user_id,
            created_by_name=(creator.full_name or creator.email) if creator else "Former user",
            created_by_department=created_by_department,
            recipient_department_id=request.recipient_department_id, recipient_user_id=request.recipient_user_id,
            recipient_employee_id=request.recipient_employee_id, recipient_name=recipient_name,
            recipient_department=recipient_department,
            decision_status=request.decision_status,
            rejection_reason=request.rejection_reason, decided_by_user_id=request.decided_by_user_id,
            decided_at=request.decided_at, content=request.content, response_content=request.response_content,
            attachment=request.attachment, attachment_name=request.attachment_name,
            attachment_size=request.attachment_size, response_attachment=request.response_attachment,
            response_attachment_name=request.response_attachment_name,
            response_attachment_size=request.response_attachment_size,
            responded_at=request.responded_at,
            attachments=[self._attachment_response(a) for a in attachments],
            rounds=[self._round_response(r) for r in rounds], rework_count=len(rounds),
            awaiting_response=awaiting, created_at=request.created_at,
            updated_at=request.updated_at,
        )

    def create_request(self, task_id: uuid.UUID, data: TaskRequestCreate) -> TaskRequestResponseModel:
        task = self._task(task_id)
        if data.recipient_user_id is None and data.recipient_employee_id is None:
            raise BusinessRuleError("Please select a user.")
        if data.recipient_user_id is not None and data.recipient_employee_id is not None:
            raise BusinessRuleError("Choose one recipient.")
        department_id = None
        recipient_user_id = data.recipient_user_id
        recipient_employee_id = data.recipient_employee_id
        if recipient_user_id:
            recipient = self.db.get(User, recipient_user_id)
            if recipient is None or recipient.organization_id != self.organization_id or not recipient.is_active:
                raise NotFoundError("Recipient not found")
        if recipient_employee_id:
            employee = self.db.get(Employee, recipient_employee_id)
            if employee is None or employee.organization_id != self.organization_id or employee.employment_status == EmploymentStatus.INACTIVE:
                raise NotFoundError("Recipient not found")
        request = TaskRequest(
            organization_id=self.organization_id, task_id=task.id, created_by_user_id=self.user.id,
            recipient_department_id=department_id, recipient_user_id=recipient_user_id,
            recipient_employee_id=recipient_employee_id, content=data.content.strip(),
        )
        self.db.add(request)
        self.db.flush()
        recipient = self.db.get(User, recipient_user_id) if recipient_user_id else None
        employee_recipient = self.db.get(Employee, recipient_employee_id) if recipient_employee_id else None
        target_name = (recipient.full_name or recipient.email) if recipient else (
            " ".join(x for x in (employee_recipient.first_name, employee_recipient.last_name) if x)
            if employee_recipient else "department"
        )
        self._audit(task, TaskActivityAction.REQUEST_SENT, f"Request sent to {target_name}: {request.content[:500]}")
        for recipient_id in self._request_recipients(request):
            self._notify(recipient_id, "New request on task",
                         f"{self.user.full_name or self.user.email} sent you a request on '{task.task_name}': {request.content[:180]}",
                         self._request_url(recipient_id))
        self.db.commit()
        self.db.refresh(request)
        return self._request_response(request)

    def list_task_requests(self, task_id: uuid.UUID) -> list[TaskRequestResponseModel]:
        task = self.db.scalar(select(Task).where(Task.id == task_id, Task.organization_id == self.organization_id))
        if task is None:
            raise NotFoundError("Task not found")
        items = self.db.scalars(select(TaskRequest).where(
            TaskRequest.organization_id == self.organization_id, TaskRequest.task_id == task.id
        ).order_by(TaskRequest.created_at.desc())).all()
        if not any(item.created_by_user_id == self.user.id or self._can_receive(item) for item in items):
            self._assert_task_access(task)
        return [self._request_response(item) for item in items]

    def request_recipients(self, *, department_id: uuid.UUID | None = None,
                           admins: bool = False) -> list[TaskRequestRecipient]:
        """HRMS request_recipients: the admins, or the active employees of one department (all when none is
        chosen). Never the person asking."""
        if admins:
            users = self.db.scalars(select(User).where(
                User.organization_id == self.organization_id, User.is_active.is_(True),
                User.role.in_((UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER)),
                User.id != self.user.id,
            ).order_by(User.full_name, User.email)).all()
            return [TaskRequestRecipient(kind="admin", id=u.id, name=u.full_name or u.email, department_name="Admin")
                    for u in users]
        self._department(department_id)
        stmt = (select(Employee, Department.name)
                .join(User, User.id == Employee.user_id)
                .outerjoin(Department, Department.id == Employee.department_id)
                .where(Employee.organization_id == self.organization_id, User.is_active.is_(True),
                       Employee.employment_status != EmploymentStatus.INACTIVE, User.id != self.user.id))
        if department_id is not None:
            stmt = stmt.where(Employee.department_id == department_id)
        rows = self.db.execute(stmt.order_by(Employee.first_name, Employee.last_name)).all()
        return [TaskRequestRecipient(
            kind="employee", id=emp.id,
            name=" ".join(p for p in (emp.first_name, emp.last_name) if p).strip() or emp.employee_code,
            department_id=emp.department_id, department_name=dept_name or "",
        ) for emp, dept_name in rows]

    def list_inbox(self, *, sent: bool = False, bucket: str | None = None) -> list[TaskRequestResponseModel]:
        """HRMS: My Request lists what I sent; External Request lists only what was sent to me (admins included)."""
        if sent:
            stmt = select(TaskRequest).where(
                TaskRequest.organization_id == self.organization_id,
                TaskRequest.created_by_user_id == self.user.id,
            )
        else:
            conditions = [TaskRequest.recipient_user_id == self.user.id]
            if self.user.employee:
                conditions.append(TaskRequest.recipient_employee_id == self.user.employee.id)
                if self.user.employee.department_id:
                    conditions.append(TaskRequest.recipient_department_id == self.user.employee.department_id)
            stmt = select(TaskRequest).where(
                TaskRequest.organization_id == self.organization_id, or_(*conditions)
            )
        if bucket == "pending":
            stmt = stmt.where(TaskRequest.decision_status == TaskRequestStatus.PENDING)
        elif bucket == "completed":
            stmt = stmt.where(TaskRequest.decision_status != TaskRequestStatus.PENDING)
        items = self.db.scalars(stmt.order_by(TaskRequest.created_at.desc())).all()
        return [self._request_response(item) for item in items]

    def decide_request(self, request_id: uuid.UUID, data: TaskRequestDecision) -> TaskRequestResponseModel:
        request = self._request(request_id)
        if request.created_by_user_id != self.user.id:
            raise ForbiddenError("Only the person who created this request can decide the submitted response.")
        if request.decision_status != TaskRequestStatus.PENDING:
            raise ConflictError("This request has already been decided.")
        if not self._has_response(request, self._latest_round(request)):
            raise BusinessRuleError("The recipient must submit a response before you can decide this request.")
        if data.decision == "REWORK":
            if not data.rework_content.strip():
                raise BusinessRuleError("Please enter the rework instructions.")
            return self.add_round(request_id, TaskRequestRoundCreate(rework_content=data.rework_content))
        reason = data.rejection_reason.strip()
        if data.decision == "REJECT" and not reason:
            raise BusinessRuleError("Please provide a reason for closing this request.")
        request.decision_status = TaskRequestStatus.ACCEPTED if data.decision == "ACCEPT" else TaskRequestStatus.REJECTED
        request.rejection_reason = reason if data.decision == "REJECT" else ""
        request.decided_by_user_id = self.user.id
        request.decided_at = clock.utcnow()
        task = self.db.get(Task, request.task_id)
        action = TaskActivityAction.REQUEST_ACCEPTED if data.decision == "ACCEPT" else TaskActivityAction.REQUEST_CLOSED
        self._audit(task, action, "Request response accepted" if data.decision == "ACCEPT" else f"Request closed: {reason}")
        label = "accepted" if data.decision == "ACCEPT" else "closed"
        task_name = self.db.get(Task, request.task_id).task_name
        for recipient_id in self._request_recipients(request):
            self._notify(recipient_id, f"Submitted request {label}",
                         f"{self.user.full_name or self.user.email} {label} the request response for '{task_name}'."
                         + (f" Reason: {reason}" if data.decision == "REJECT" else ""),
                         self._request_url(recipient_id, bucket="completed"))
        self.db.commit()
        self.db.refresh(request)
        return self._request_response(request)

    def respond(self, request_id: uuid.UUID, data: TaskRequestResponseInput) -> TaskRequestResponseModel:
        request = self._request(request_id)
        if not self._is_recipient(request):
            raise ForbiddenError("Only the recipient of this request can submit the requirement.")
        if request.decision_status != TaskRequestStatus.PENDING:
            raise ConflictError("This request has already been decided.")
        current = self._latest_round(request)
        if (current.responded_at if current else request.responded_at) is not None or \
                (current.response_content.strip() if current else request.response_content.strip()):
            raise ConflictError("This response is already submitted. Wait for the requester to accept it or ask for rework.")
        content = data.content.strip()
        has_files = self.db.scalar(select(TaskRequestAttachment.id).where(
            TaskRequestAttachment.task_request_id == request.id,
            TaskRequestAttachment.kind == TaskRequestAttachmentKind.RESPONSE,
            TaskRequestAttachment.round_id == current.id if current else TaskRequestAttachment.round_id.is_(None),
        ).limit(1))
        if not content and not has_files:
            raise BusinessRuleError("Please provide requirement content or attach at least one file.")
        if current is not None:
            current.response_content = content
            current.responded_at = clock.utcnow()
        else:
            request.response_content = content
            request.responded_at = clock.utcnow()
        self._audit(self.db.get(Task, request.task_id), TaskActivityAction.REQUEST_RESPONDED,
                    f"Request response submitted: {content[:500] or 'Attachment submitted'}")
        task_name = self.db.get(Task, request.task_id).task_name
        self._notify(request.created_by_user_id, "Request requirement submitted",
                     f"{self.user.full_name or self.user.email} submitted requirement on '{task_name}': "
                     f"{content[:180] or 'Requirement submitted'}",
                     self._request_url(request.created_by_user_id, tab="my"))
        self.db.commit()
        self.db.refresh(request)
        return self._request_response(request)

    def add_round(self, request_id: uuid.UUID, data: TaskRequestRoundCreate) -> TaskRequestResponseModel:
        """HRMS rework: the requester sends the submitted response back. Earlier responses stay in the history."""
        request = self._request(request_id)
        if request.created_by_user_id != self.user.id:
            raise ForbiddenError("Only the person who created this request can ask for rework.")
        if request.decision_status != TaskRequestStatus.PENDING:
            raise ConflictError("This request has already been decided.")
        last_round = self._latest_round(request)
        if not self._has_response(request, last_round):
            raise BusinessRuleError("The recipient must submit a response before you can decide this request.")
        content = data.rework_content.strip()
        if not content:
            raise BusinessRuleError("Please enter the rework instructions.")
        last_number = last_round.round_number if last_round else 0
        self.db.add(TaskRequestRound(
            task_request_id=request.id, round_number=last_number + 1, rework_content=content,
        ))
        self._audit(self.db.get(Task, request.task_id), TaskActivityAction.REQUEST_REWORK_REQUESTED,
                    f"Request response sent back for rework: {content[:500]}")
        request.decided_by_user_id = self.user.id
        request.decided_at = clock.utcnow()
        for recipient_id in self._request_recipients(request):
            self._notify(recipient_id, "Task request needs rework",
                         f"{self.user.full_name or self.user.email} requested rework on '{self.db.get(Task, request.task_id).task_name}'.",
                         self._request_url(recipient_id))
        self.db.commit()
        self.db.refresh(request)
        return self._request_response(request)

    def add_attachment(self, request_id: uuid.UUID, data: TaskRequestAttachmentCreate) -> TaskRequestAttachmentResponse:
        request = self._request(request_id)
        if request.created_by_user_id != self.user.id and not self._can_receive(request):
            raise NotFoundError("Task request not found")
        round_obj = None
        if data.round_id:
            round_obj = self.db.scalar(select(TaskRequestRound).where(
                TaskRequestRound.id == data.round_id, TaskRequestRound.task_request_id == request.id
            ))
            if round_obj is None:
                raise NotFoundError("Task request round not found")
        if data.kind == TaskRequestAttachmentKind.REWORK and (round_obj is None or request.created_by_user_id != self.user.id):
            raise BusinessRuleError("Rework files must belong to a round created by the requester")
        if data.kind == TaskRequestAttachmentKind.REQUEST and request.created_by_user_id != self.user.id:
            raise ForbiddenError("Only the requester can attach files to the request.")
        if data.kind == TaskRequestAttachmentKind.RESPONSE:
            if not self._is_recipient(request):
                raise ForbiddenError("Only the recipient of this request can submit the requirement.")
            latest = self._latest_round(request)
            if request.decision_status != TaskRequestStatus.PENDING or (round_obj.id if round_obj else None) != (latest.id if latest else None):
                raise ConflictError("Attach response files to the current round of an open request.")
            if (latest.responded_at if latest else request.responded_at) is not None:
                raise ConflictError("This response is already submitted. Wait for the requester to accept it or ask for rework.")
        try:
            content = base64.b64decode(data.content_base64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise BusinessRuleError("Attachment must contain valid base64 data") from exc
        if not content or len(content) > MAX_REQUEST_FILE_BYTES:
            raise BusinessRuleError("Attachment must be between 1 byte and 10 MB")
        item = TaskRequestAttachment(
            task_request_id=request.id, round_id=round_obj.id if round_obj else None,
            kind=data.kind, filename=data.filename.replace("\\", "/").rsplit("/", 1)[-1][:255],
            content_type=data.content_type or "application/octet-stream", size_bytes=len(content),
            data=content, uploaded_by_user_id=self.user.id,
        )
        self.db.add(item)
        self.db.flush()
        audit_action = (
            TaskActivityAction.REQUEST_SENT if data.kind == TaskRequestAttachmentKind.REQUEST
            else TaskActivityAction.REQUEST_RESPONDED if data.kind == TaskRequestAttachmentKind.RESPONSE
            else TaskActivityAction.REQUEST_REWORK_REQUESTED
        )
        self._audit(self.db.get(Task, request.task_id), audit_action,
                    f"Request attachment added ({data.kind.value.lower()}): {item.filename}")
        if data.kind == TaskRequestAttachmentKind.REQUEST:
            request.attachment = f"request-attachments/{item.id}"
            request.attachment_name = item.filename
            request.attachment_size = item.size_bytes
        elif data.kind == TaskRequestAttachmentKind.RESPONSE and round_obj is None:
            request.response_attachment = f"request-attachments/{item.id}"
            request.response_attachment_name = item.filename
            request.response_attachment_size = item.size_bytes
        self.db.commit()
        self.db.refresh(item)
        return self._attachment_response(item)

    def get_attachment(self, request_id: uuid.UUID, attachment_id: uuid.UUID) -> TaskRequestAttachment:
        request = self._request(request_id)
        item = self.db.scalar(select(TaskRequestAttachment).where(
            TaskRequestAttachment.id == attachment_id,
            TaskRequestAttachment.task_request_id == request.id,
        ))
        if item is None:
            raise NotFoundError("Attachment not found")
        return item
