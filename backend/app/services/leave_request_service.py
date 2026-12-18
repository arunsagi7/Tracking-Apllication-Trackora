import uuid

from sqlalchemy import Row
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.leave_request import LeaveRequest, LeaveStatus, LeaveType
from app.models.notification import Notification, NotificationEventType
from app.models.user import User
from app.repositories.activity_repository import ActivityRepository
from app.repositories.leave_request_repository import LeaveRequestRepository
from app.schemas.leave_request import LeaveDecision, LeaveRequestCreate, LeaveRequestResponse
from app.services.access_policy import manager_department_id


class LeaveRequestService:
    """Leave / permission requests. The organization is ALWAYS the signed-in user's organization."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.repo = LeaveRequestRepository(db)

    # ---- helpers --------------------------------------------------------------------
    def _my_employee(self) -> Employee:
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile, so it cannot submit requests")
        if employee.employment_status == EmploymentStatus.INACTIVE:
            raise ForbiddenError("Inactive employees cannot submit requests")
        return employee

    @staticmethod
    def _full_name(first: str, last: str | None) -> str:
        return first if not last else f"{first} {last}"

    def _from_model(self, leave: LeaveRequest, employee: Employee) -> LeaveRequestResponse:
        return self._build(leave, self._full_name(employee.first_name, employee.last_name), employee.employee_code)

    def _from_row(self, row: Row) -> LeaveRequestResponse:
        leave, first, last, code = row
        return self._build(leave, self._full_name(first, last), code)

    @staticmethod
    def _build(leave: LeaveRequest, name: str, code: str) -> LeaveRequestResponse:
        return LeaveRequestResponse(
            id=leave.id, employee_id=leave.employee_id, employee_name=name, employee_code=code,
            request_type=leave.request_type, subject=leave.subject, reason=leave.reason,
            start_date=leave.start_date, end_date=leave.end_date,
            start_time=leave.start_time, end_time=leave.end_time, status=leave.status,
            decision_note=leave.decision_note, decided_by_user_id=leave.decided_by_user_id,
            decided_at=leave.decided_at, created_at=leave.created_at,
        )

    # ---- notifications (web bell + Windows app) -------------------------------------
    @staticmethod
    def _kind(leave: LeaveRequest) -> str:
        return "Permission" if leave.request_type == LeaveType.PERMISSION else "Leave"

    @staticmethod
    def _when(leave: LeaveRequest) -> str:
        if leave.start_date and leave.end_date and leave.start_date != leave.end_date:
            return f"{leave.start_date:%d %b} – {leave.end_date:%d %b %Y}"
        day = leave.start_date or leave.end_date
        times = (f" {leave.start_time:%H:%M}–{leave.end_time:%H:%M}"
                 if leave.start_time and leave.end_time else "")
        return f"{day:%d %b %Y}{times}" if day else times.strip()

    def _notify(self, recipient_user_id: uuid.UUID | None, sender: str, title: str, message: str, url: str) -> None:
        if recipient_user_id is None or recipient_user_id == self.user.id:
            return
        self.db.add(Notification(
            organization_id=self.organization_id, recipient_user_id=recipient_user_id, sender_name=sender[:150],
            title=title[:200], message=message, event_type=NotificationEventType.GENERAL, action_url=url))

    # ---- employee actions -----------------------------------------------------------
    def create(self, data: LeaveRequestCreate) -> LeaveRequestResponse:
        employee = self._my_employee()
        if data.request_type == LeaveType.LEAVE and not (data.start_date and data.end_date):
            raise BusinessRuleError("A leave request needs a start date and an end date")
        if data.start_date and data.end_date and data.end_date < data.start_date:
            raise BusinessRuleError("The end date must not be before the start date")
        if data.start_time and data.end_time and data.end_time <= data.start_time:
            raise BusinessRuleError("The end time must be after the start time")
        leave = LeaveRequest(
            organization_id=self.organization_id, employee_id=employee.id,
            request_type=data.request_type, subject=data.subject, reason=data.reason or "",
            start_date=data.start_date, end_date=data.end_date,
            start_time=data.start_time, end_time=data.end_time, status=LeaveStatus.PENDING,
        )
        self.repo.add(leave)
        # Tell the people who decide: the organization's admins and the employee's department manager.
        name = self._full_name(employee.first_name, employee.last_name)
        when = self._when(leave)
        for reviewer in ActivityRepository(self.db).idle_reviewers(self.organization_id, employee.department_id):
            self._notify(reviewer, name, f"{self._kind(leave)} request from {name}",
                         f"{leave.subject}{f' · {when}' if when else ''}", "/leave")
        self.db.commit()
        self.db.refresh(leave)
        return self._from_model(leave, employee)

    def list_mine(self, offset: int, limit: int) -> tuple[list[LeaveRequestResponse], int]:
        employee = self._my_employee()
        rows, total = self.repo.list(self.organization_id, employee_id=employee.id, offset=offset, limit=limit)
        return [self._from_row(r) for r in rows], total

    # ---- manager / admin actions ----------------------------------------------------
    def list_for_review(
        self, offset: int, limit: int, status: LeaveStatus | None = None
    ) -> tuple[list[LeaveRequestResponse], int]:
        department_id: uuid.UUID | None = None
        if self.user.role == UserRole.MANAGER:
            department_id = manager_department_id(self.user)
            if department_id is None:
                return [], 0
        rows, total = self.repo.list(
            self.organization_id, department_id=department_id, status=status, offset=offset, limit=limit
        )
        return [self._from_row(r) for r in rows], total

    def decide(self, request_id: uuid.UUID, data: LeaveDecision) -> LeaveRequestResponse:
        leave = self.repo.get(self.organization_id, request_id)
        if leave is None:
            raise NotFoundError("Leave request not found")
        employee = self.db.get(Employee, leave.employee_id)
        if employee is None or employee.organization_id != self.organization_id:
            raise NotFoundError("Leave request not found")
        # A manager may only decide requests from employees in their OWN department.
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or employee.department_id != own:
                raise NotFoundError("Leave request not found")
        if employee.user_id == self.user.id:
            raise ForbiddenError("You cannot decide your own leave request")
        if leave.status != LeaveStatus.PENDING:
            raise ConflictError("This request has already been decided")
        if data.status not in (LeaveStatus.APPROVED, LeaveStatus.REJECTED):
            raise BusinessRuleError("A decision must be APPROVED or REJECTED")
        leave.status = data.status
        leave.decision_note = data.decision_note or ""
        leave.decided_by_user_id = self.user.id
        leave.decided_at = clock.utcnow()
        verdict = "approved" if data.status == LeaveStatus.APPROVED else "rejected"
        when = self._when(leave)
        note = f" Note: {leave.decision_note}" if leave.decision_note else ""
        self._notify(employee.user_id, self.user.email, f"{self._kind(leave)} {verdict}",
                     f"Your {self._kind(leave).lower()} request '{leave.subject}'{f' ({when})' if when else ''} was {verdict}.{note}",
                     "/me/leave")
        self.db.commit()
        self.db.refresh(leave)
        return self._from_model(leave, employee)
