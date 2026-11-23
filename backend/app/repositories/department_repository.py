import uuid
from collections.abc import Sequence

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from app.models.department import Department
from app.models.employee import Employee
from app.repositories.pagination import count_rows


class DepartmentRepository:
    """All queries are filtered by organization_id."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get(self, organization_id: uuid.UUID, department_id: uuid.UUID) -> Department | None:
        return self.db.scalar(
            select(Department).where(
                Department.organization_id == organization_id, Department.id == department_id
            )
        )

    def get_by_name(
        self, organization_id: uuid.UUID, name: str, exclude_id: uuid.UUID | None = None
    ) -> Department | None:
        """Case-insensitive: "design" and "Design" are the same department name."""
        stmt = select(Department).where(
            Department.organization_id == organization_id,
            func.lower(Department.name) == name.strip().lower(),
        )
        if exclude_id is not None:
            stmt = stmt.where(Department.id != exclude_id)
        return self.db.scalar(stmt)

    def employee_counts(
        self, organization_id: uuid.UUID, department_ids: Sequence[uuid.UUID]
    ) -> dict[uuid.UUID, int]:
        """Employees per department in ONE grouped query (departments with none are absent)."""
        if not department_ids:
            return {}
        rows = self.db.execute(
            select(Employee.department_id, func.count(Employee.id))
            .where(Employee.organization_id == organization_id, Employee.department_id.in_(department_ids))
            .group_by(Employee.department_id)
        ).all()
        return {department_id: count for department_id, count in rows}

    def list(
        self, organization_id: uuid.UUID, offset: int, limit: int, search: str | None = None
    ) -> tuple[Sequence[Department], int]:
        stmt = select(Department).where(Department.organization_id == organization_id)
        term = (search or "").strip()
        if term:
            escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            pattern = f"%{escaped}%"
            stmt = stmt.where(
                or_(Department.name.ilike(pattern, escape="\\"), Department.description.ilike(pattern, escape="\\"))
            )
        total = count_rows(self.db, stmt)
        items = self.db.scalars(stmt.order_by(Department.name, Department.id).offset(offset).limit(limit)).all()
        return items, total

    def add(self, department: Department) -> Department:
        self.db.add(department)
        self.db.flush()
        return department

    def unassign_employees(self, organization_id: uuid.UUID, department_id: uuid.UUID) -> None:
        self.db.execute(
            update(Employee)
            .where(Employee.organization_id == organization_id, Employee.department_id == department_id)
            .values(department_id=None)
        )

    def delete(self, department: Department) -> None:
        self.db.delete(department)
        self.db.flush()
