import uuid

from sqlalchemy import Row, select
from sqlalchemy.orm import Session

from app.models.employee import Employee
from app.models.leave_request import LeaveRequest, LeaveStatus
from app.repositories.pagination import count_rows


class LeaveRequestRepository:
    """Every query is filtered by organization_id (tenant isolation)."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def add(self, leave: LeaveRequest) -> LeaveRequest:
        self.db.add(leave)
        self.db.flush()
        return leave

    def get(self, organization_id: uuid.UUID, request_id: uuid.UUID) -> LeaveRequest | None:
        return self.db.scalar(
            select(LeaveRequest).where(
                LeaveRequest.organization_id == organization_id,
                LeaveRequest.id == request_id,
            )
        )

    def _rows_query(self, organization_id: uuid.UUID):
        # Join the employee so the response carries a name/code without an N+1 per row.
        return (
            select(LeaveRequest, Employee.first_name, Employee.last_name, Employee.employee_code)
            .join(Employee, LeaveRequest.employee_id == Employee.id)
            .where(LeaveRequest.organization_id == organization_id)
        )

    def list(
        self,
        organization_id: uuid.UUID,
        *,
        employee_id: uuid.UUID | None = None,
        department_id: uuid.UUID | None = None,
        status: LeaveStatus | None = None,
        offset: int = 0,
        limit: int = 20,
    ) -> tuple[list[Row], int]:
        stmt = self._rows_query(organization_id)
        if employee_id is not None:
            stmt = stmt.where(LeaveRequest.employee_id == employee_id)
        if department_id is not None:
            stmt = stmt.where(Employee.department_id == department_id)
        if status is not None:
            stmt = stmt.where(LeaveRequest.status == status)
        total = count_rows(self.db, stmt)
        rows = self.db.execute(
            stmt.order_by(LeaveRequest.created_at.desc()).offset(offset).limit(limit)
        ).all()
        return list(rows), total
