import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import EmailStr, Field, SecretStr, StringConstraints, field_validator, model_validator

from app.core.password_policy import check_password
from app.models.enums import EmploymentStatus, UserRole
from app.schemas.common import InputModel, ORMModel
from app.schemas.department import DepartmentResponse
from app.schemas.organization import Phone
from app.schemas.user import UserResponse

EmployeeCode = Annotated[
    str, StringConstraints(min_length=1, max_length=50, pattern=r"^[A-Za-z0-9._\-]+$")
]
Name = Annotated[str, StringConstraints(min_length=1, max_length=100)]
Designation = Annotated[str, StringConstraints(min_length=1, max_length=120)]


class EmployeeCreate(InputModel):
    """Creates the employee profile together with its login identity.

    Without ``password`` the person has a profile but cannot log in yet. ``role`` may only be
    EMPLOYEE, CONSULTANT, TEAM_LEAD or MANAGER: ADMIN and SUPER_ADMIN can never be granted through this endpoint.
    """

    email: EmailStr
    employee_code: EmployeeCode
    first_name: Name
    last_name: Name | None = None
    department_id: uuid.UUID | None = None
    reports_to_user_id: uuid.UUID | None = None
    team_lead_order: int | None = Field(default=None, ge=1, le=3)
    designation: Designation | None = None
    phone: Phone | None = None
    date_of_joining: date | None = None
    employment_status: EmploymentStatus = EmploymentStatus.ACTIVE
    role: UserRole = UserRole.EMPLOYEE
    password: SecretStr | None = None

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.lower()

    @field_validator("role")
    @classmethod
    def _role_is_not_privileged(cls, value: UserRole) -> UserRole:
        if value not in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.TEAM_LEAD, UserRole.MANAGER):
            raise ValueError("role must be EMPLOYEE, CONSULTANT, TEAM_LEAD or MANAGER")
        return value

    @model_validator(mode="after")
    def _password_is_strong(self) -> "EmployeeCreate":
        if self.password is not None:
            check_password(self.password.get_secret_value(), self.email)
        return self


class EmployeeUpdate(InputModel):
    """Partial update: only fields that are sent are changed. Send null to clear optional fields."""

    employee_code: EmployeeCode | None = None
    first_name: Name | None = None
    last_name: Name | None = None
    department_id: uuid.UUID | None = None
    reports_to_user_id: uuid.UUID | None = None
    team_lead_order: int | None = Field(default=None, ge=1, le=3)
    role: UserRole | None = None
    designation: Designation | None = None
    phone: Phone | None = None
    date_of_joining: date | None = None
    employment_status: EmploymentStatus | None = None

    @field_validator("role")
    @classmethod
    def _role_is_not_privileged(cls, value: UserRole | None) -> UserRole | None:
        if value is not None and value not in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.TEAM_LEAD, UserRole.MANAGER):
            raise ValueError("role must be EMPLOYEE, CONSULTANT, TEAM_LEAD or MANAGER")
        return value

    @model_validator(mode="after")
    def _required_fields_not_null(self) -> "EmployeeUpdate":
        for field in ("employee_code", "first_name", "employment_status", "role"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class EmployeeResponse(ORMModel):
    id: uuid.UUID
    organization_id: uuid.UUID
    user_id: uuid.UUID
    department_id: uuid.UUID | None
    reports_to_user_id: uuid.UUID | None = None
    reports_to_name: str | None = None
    reports_to_role: UserRole | None = None
    reports_to_team_lead_order: int | None = None
    team_lead_order: int | None = None
    employee_code: str
    first_name: str
    last_name: str | None
    designation: str | None
    phone: str | None
    date_of_joining: date | None
    employment_status: EmploymentStatus
    created_at: datetime
    updated_at: datetime
    user: UserResponse
    department: DepartmentResponse | None


class EmployeeBulkItem(InputModel):
    """One row submitted to POST /employees/bulk. Accepts department_id or department_name."""

    email: EmailStr
    employee_code: EmployeeCode
    first_name: Name
    last_name: Name | None = None
    department_id: uuid.UUID | None = None
    department_name: str | None = None
    reports_to_user_id: uuid.UUID | None = None
    team_lead_order: int | None = Field(default=None, ge=1, le=3)
    designation: Designation | None = None
    phone: Phone | None = None
    date_of_joining: date | None = None
    employment_status: EmploymentStatus = EmploymentStatus.ACTIVE
    role: UserRole = UserRole.EMPLOYEE
    password: SecretStr | None = None

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.strip().lower()

    @field_validator("role")
    @classmethod
    def _role_is_not_privileged(cls, value: UserRole) -> UserRole:
        if value not in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.TEAM_LEAD, UserRole.MANAGER):
            raise ValueError("role must be EMPLOYEE, CONSULTANT, TEAM_LEAD or MANAGER")
        return value

    @model_validator(mode="after")
    def _password_is_strong(self) -> "EmployeeBulkItem":
        if self.password is not None:
            check_password(self.password.get_secret_value(), self.email)
        return self


class EmployeeBulkRequest(InputModel):
    employees: Annotated[list[EmployeeBulkItem], Field(min_length=1, max_length=200)]
    create_missing_departments: bool = True


class EmployeeBulkRowResult(ORMModel):
    index: int
    employee_code: str
    email: str
    status: Literal["created", "failed"]
    employee_id: uuid.UUID | None = None
    error: str | None = None


class EmployeeBulkResponse(ORMModel):
    created_count: int
    failed_count: int
    results: list[EmployeeBulkRowResult]
