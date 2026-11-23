import uuid
from collections.abc import Sequence

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import ConflictError, NotFoundError
from app.models.department import Department
from app.repositories.department_repository import DepartmentRepository
from app.schemas.department import DepartmentCreate, DepartmentUpdate


class DepartmentService:
    """Business rules for departments. Every operation is scoped to one organization."""

    def __init__(self, db: Session, organization_id: uuid.UUID) -> None:
        self.db = db
        self.organization_id = organization_id
        self.repo = DepartmentRepository(db)

    def _duplicate(self, name: str) -> ConflictError:
        return ConflictError(f"A department named '{name}' already exists in this organization")

    def _with_count(self, department: Department) -> Department:
        department.employee_count = self.repo.employee_counts(self.organization_id, [department.id]).get(department.id, 0)
        return department

    def create(self, data: DepartmentCreate) -> Department:
        if self.repo.get_by_name(self.organization_id, data.name):
            raise self._duplicate(data.name)
        department = Department(organization_id=self.organization_id, **data.model_dump())
        try:
            self.repo.add(department)
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise self._duplicate(data.name) from exc
        return self._with_count(department)

    def get(self, department_id: uuid.UUID) -> Department:
        department = self.repo.get(self.organization_id, department_id)
        if department is None:
            raise NotFoundError("Department not found")
        return self._with_count(department)

    def list(self, offset: int, limit: int, search: str | None = None) -> tuple[Sequence[Department], int]:
        items, total = self.repo.list(self.organization_id, offset, limit, search)
        counts = self.repo.employee_counts(self.organization_id, [d.id for d in items])
        for department in items:
            department.employee_count = counts.get(department.id, 0)
        return items, total

    def update(self, department_id: uuid.UUID, data: DepartmentUpdate) -> Department:
        department = self.get(department_id)
        changes = data.model_dump(exclude_unset=True)
        new_name = changes.get("name")
        if new_name and self.repo.get_by_name(self.organization_id, new_name, exclude_id=department.id):
            raise self._duplicate(new_name)
        for field, value in changes.items():
            setattr(department, field, value)
        try:
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise self._duplicate(new_name or department.name) from exc
        return self._with_count(department)

    def delete(self, department_id: uuid.UUID, unassign_employees: bool = False) -> None:
        """Deletes a department.

        Safe by default: if employees are still assigned the delete is refused (409) so nobody is
        silently left without a department. The caller can pass ``unassign_employees=True`` to
        confirm explicitly; the employees are kept (never deleted) and simply become unassigned.
        """
        department = self.get(department_id)
        if department.employee_count and not unassign_employees:
            n = department.employee_count
            raise ConflictError(
                f"{n} employee{'s are' if n != 1 else ' is'} still assigned to this department. "
                "Reassign them first, or confirm that they should be left without a department."
            )
        self.repo.unassign_employees(self.organization_id, department.id)
        self.repo.delete(department)
        self.db.commit()
