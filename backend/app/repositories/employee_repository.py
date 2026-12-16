import uuid
from collections.abc import Sequence

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session, selectinload

from app.models.employee import Employee
from app.models.enums import EmploymentStatus
from app.models.user import User
from app.repositories.pagination import count_rows


def _like_pattern(term: str) -> str:
    """Contains-match pattern with the user's own % and _ treated literally."""
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


_EAGER = (
    selectinload(Employee.user),
    selectinload(Employee.department),
    selectinload(Employee.reports_to_user).selectinload(User.employee),
)


class EmployeeRepository:
    """All queries are filtered by organization_id."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get(self, organization_id: uuid.UUID, employee_id: uuid.UUID) -> Employee | None:
        return self.db.scalar(
            select(Employee)
            .options(*_EAGER)
            .where(Employee.organization_id == organization_id, Employee.id == employee_id)
        )

    def get_by_code(self, organization_id: uuid.UUID, employee_code: str) -> Employee | None:
        return self.db.scalar(
            select(Employee).where(
                Employee.organization_id == organization_id, Employee.employee_code == employee_code
            )
        )

    def list(
        self,
        organization_id: uuid.UUID,
        offset: int,
        limit: int,
        department_id: uuid.UUID | None = None,
        employment_status: EmploymentStatus | None = None,
        search: str | None = None,
        reports_to_user_id: uuid.UUID | None = None,
    ) -> tuple[Sequence[Employee], int]:
        stmt = select(Employee).where(Employee.organization_id == organization_id)
        term = (search or "").strip()
        if term:
            pattern = _like_pattern(term)
            full_name = func.concat(Employee.first_name, " ", func.coalesce(Employee.last_name, ""))
            stmt = stmt.where(
                or_(
                    Employee.employee_code.ilike(pattern, escape="\\"),
                    Employee.first_name.ilike(pattern, escape="\\"),
                    Employee.last_name.ilike(pattern, escape="\\"),
                    full_name.ilike(pattern, escape="\\"),
                )
            )
        if department_id is not None:
            stmt = stmt.where(Employee.department_id == department_id)
        if reports_to_user_id is not None:
            stmt = stmt.where(Employee.reports_to_user_id == reports_to_user_id)
        if employment_status is not None:
            stmt = stmt.where(Employee.employment_status == employment_status)
        total = count_rows(self.db, stmt)
        items = self.db.scalars(
            stmt.options(*_EAGER).order_by(Employee.employee_code, Employee.id).offset(offset).limit(limit)
        ).all()
        return items, total

    def add(self, employee: Employee) -> Employee:
        self.db.add(employee)
        self.db.flush()
        return employee

    def delete(self, employee: Employee) -> None:
        self.db.delete(employee)
        self.db.flush()

    def clear_reports_to(self, organization_id: uuid.UUID, manager_user_id: uuid.UUID) -> None:
        self.db.execute(
            update(Employee)
            .where(
                Employee.organization_id == organization_id,
                Employee.reports_to_user_id == manager_user_id,
            )
            .values(reports_to_user_id=None)
        )
        self.db.flush()
