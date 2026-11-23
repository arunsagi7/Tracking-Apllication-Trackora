import uuid
from collections.abc import Sequence

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.core.security import hash_password
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.user import User
from app.repositories.department_repository import DepartmentRepository
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.user_repository import UserRepository
from app.schemas.employee import EmployeeCreate, EmployeeUpdate


class EmployeeService:
    """Business rules for employees. Every operation is scoped to one organization."""

    def __init__(self, db: Session, organization_id: uuid.UUID) -> None:
        self.db = db
        self.organization_id = organization_id
        self.employees = EmployeeRepository(db)
        self.departments = DepartmentRepository(db)
        self.users = UserRepository(db)

    # -- helpers -----------------------------------------------------------------
    def _ensure_department(self, department_id: uuid.UUID | None) -> None:
        if department_id is not None and self.departments.get(self.organization_id, department_id) is None:
            raise BusinessRuleError("department_id does not exist in this organization")

    def _ensure_code_free(self, employee_code: str) -> None:
        if self.employees.get_by_code(self.organization_id, employee_code):
            raise ConflictError(f"Employee code '{employee_code}' already exists in this organization")

    # -- operations --------------------------------------------------------------
    def create(self, data: EmployeeCreate) -> Employee:
        self._ensure_department(data.department_id)
        self._ensure_code_free(data.employee_code)
        if self.users.get_by_email(self.organization_id, data.email):
            raise ConflictError(f"A user with email '{data.email}' already exists in this organization")

        user = User(
            organization_id=self.organization_id,
            email=data.email,
            password_hash=hash_password(data.password.get_secret_value()) if data.password else None,
            role=data.role,  # schema allows only EMPLOYEE or MANAGER
        )
        fields = data.model_dump(exclude={"email", "role", "password"})
        try:
            self.users.add(user)
            employee = self.employees.add(
                Employee(organization_id=self.organization_id, user_id=user.id, **fields)
            )
            self.db.commit()
        except IntegrityError as exc:  # lost a race against another request
            self.db.rollback()
            raise ConflictError("Employee code or email already exists in this organization") from exc
        return self.get(employee.id)

    def get(self, employee_id: uuid.UUID) -> Employee:
        employee = self.employees.get(self.organization_id, employee_id)
        if employee is None:
            raise NotFoundError("Employee not found")
        return employee

    def list(
        self,
        offset: int,
        limit: int,
        department_id: uuid.UUID | None = None,
        employment_status: EmploymentStatus | None = None,
        search: str | None = None,
    ) -> tuple[Sequence[Employee], int]:
        return self.employees.list(self.organization_id, offset, limit, department_id, employment_status, search)

    def update(self, employee_id: uuid.UUID, data: EmployeeUpdate) -> Employee:
        employee = self.get(employee_id)
        changes = data.model_dump(exclude_unset=True)
        if "department_id" in changes:
            self._ensure_department(changes["department_id"])
        new_code = changes.get("employee_code")
        if new_code and new_code != employee.employee_code:
            self._ensure_code_free(new_code)
        for field, value in changes.items():
            setattr(employee, field, value)
        try:
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise ConflictError("Employee code already exists in this organization") from exc
        self.db.expire(employee)  # reload relationships (department may have changed)
        return self.get(employee_id)

    def delete(self, employee_id: uuid.UUID) -> None:
        """Deletes the employee profile and the login identity that was created with it."""
        employee = self.get(employee_id)
        user = employee.user
        try:
            self.employees.delete(employee)
            if user.role in (UserRole.EMPLOYEE, UserRole.MANAGER):
                self.users.delete(user)
            self.db.commit()
        except IntegrityError:
            # Attendance history references the employee: keep the records, deactivate instead.
            self.db.rollback()
            raise ConflictError(
                "This employee has attendance records and cannot be deleted. "
                "Set the employee to Inactive instead."
            ) from None
