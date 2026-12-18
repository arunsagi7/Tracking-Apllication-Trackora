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
from app.models.enums import UserRole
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
from app.schemas.task import (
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
from app.models.task_assignment import TaskAssignment

MAX_REQUEST_FILE_BYTES = 10 * 1024 * 1024


class TaskCollaborationService:
    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id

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
        elif self.user.role == UserRole.EMPLOYEE:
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
                self.db.delete(rule)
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
            rounds=[self._round_response(r) for r in rounds], created_at=request.created_at,
            updated_at=request.updated_at,
        )

    def create_request(self, task_id: uuid.UUID, data: TaskRequestCreate) -> TaskRequestResponseModel:
        task = self._task(task_id)
        targets = sum(x is not None for x in (data.recipient_department_id, data.recipient_user_id, data.recipient_employee_id))
        if targets != 1:
            raise BusinessRuleError("Choose exactly one recipient: a department, user, or employee")
        department_id = data.recipient_department_id
        recipient_user_id = data.recipient_user_id
        recipient_employee_id = data.recipient_employee_id
        if department_id:
            self._department(department_id)
        if recipient_user_id:
            recipient = self.db.get(User, recipient_user_id)
            if recipient is None or recipient.organization_id != self.organization_id or not recipient.is_active:
                raise NotFoundError("Recipient not found")
        if recipient_employee_id:
            employee = self.db.get(Employee, recipient_employee_id)
            if employee is None or employee.organization_id != self.organization_id:
                raise NotFoundError("Recipient not found")
        request = TaskRequest(
            organization_id=self.organization_id, task_id=task.id, created_by_user_id=self.user.id,
            recipient_department_id=department_id, recipient_user_id=recipient_user_id,
            recipient_employee_id=recipient_employee_id, content=data.content.strip(),
        )
        self.db.add(request)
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

    def list_inbox(self, *, sent: bool = False) -> list[TaskRequestResponseModel]:
        if sent:
            stmt = select(TaskRequest).where(
                TaskRequest.organization_id == self.organization_id,
                TaskRequest.created_by_user_id == self.user.id,
            )
        elif self.user.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MANAGER):
            stmt = select(TaskRequest).where(TaskRequest.organization_id == self.organization_id)
        else:
            conditions = [TaskRequest.recipient_user_id == self.user.id]
            if self.user.employee:
                conditions.append(TaskRequest.recipient_employee_id == self.user.employee.id)
                if self.user.employee.department_id:
                    conditions.append(TaskRequest.recipient_department_id == self.user.employee.department_id)
            stmt = select(TaskRequest).where(
                TaskRequest.organization_id == self.organization_id, or_(*conditions)
            )
        items = self.db.scalars(stmt.order_by(TaskRequest.created_at.desc())).all()
        return [self._request_response(item) for item in items]

    def decide_request(self, request_id: uuid.UUID, data: TaskRequestDecision) -> TaskRequestResponseModel:
        request = self._request(request_id)
        is_requester = request.created_by_user_id == self.user.id
        if not is_requester and not self._can_receive(request):
            raise NotFoundError("Task request not found")
        if request.decision_status != TaskRequestStatus.PENDING:
            raise ConflictError("This task request has already been decided")
        request.decision_status = TaskRequestStatus.ACCEPTED if data.decision == "ACCEPT" else TaskRequestStatus.REJECTED
        request.rejection_reason = data.rejection_reason.strip() if data.decision == "REJECT" else ""
        request.decided_by_user_id = self.user.id
        request.decided_at = clock.utcnow()
        self.db.commit()
        self.db.refresh(request)
        return self._request_response(request)

    def respond(self, request_id: uuid.UUID, data: TaskRequestResponseInput) -> TaskRequestResponseModel:
        request = self._request(request_id)
        if not self._can_receive(request):
            raise NotFoundError("Task request not found")
        if request.decision_status == TaskRequestStatus.REJECTED:
            raise ConflictError("This task request has already been closed")
        pending_round = self.db.scalar(select(TaskRequestRound).where(
            TaskRequestRound.task_request_id == request.id, TaskRequestRound.responded_at.is_(None)
        ).order_by(TaskRequestRound.round_number.desc()))
        if pending_round:
            pending_round.response_content = data.content.strip()
            pending_round.responded_at = clock.utcnow()
        else:
            if request.responded_at is not None:
                raise ConflictError("A response has already been submitted")
            request.response_content = data.content.strip()
            request.responded_at = clock.utcnow()
        self.db.commit()
        self.db.refresh(request)
        return self._request_response(request)

    def add_round(self, request_id: uuid.UUID, data: TaskRequestRoundCreate) -> TaskRequestResponseModel:
        request = self._request(request_id)
        if request.created_by_user_id != self.user.id:
            raise NotFoundError("Task request not found")
        last_round = self.db.scalar(select(TaskRequestRound).where(
            TaskRequestRound.task_request_id == request.id
        ).order_by(TaskRequestRound.round_number.desc()).limit(1))
        has_response = last_round.responded_at is not None if last_round else request.responded_at is not None
        if request.decision_status == TaskRequestStatus.REJECTED or not has_response:
            raise ConflictError("A follow-up can be requested after the recipient responds")
        last_number = last_round.round_number if last_round else 0
        self.db.add(TaskRequestRound(
            task_request_id=request.id, round_number=last_number + 1,
            rework_content=data.rework_content.strip(),
        ))
        request.responded_at = None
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
        if data.kind == TaskRequestAttachmentKind.RESPONSE and not self._can_receive(request):
            raise BusinessRuleError("Only the recipient can add a response attachment")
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
