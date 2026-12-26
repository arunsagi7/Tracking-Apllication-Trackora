import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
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


class EmployeeExperienceEntry(InputModel):
    title: str = Field(min_length=1, max_length=150)
    employment_type: Literal["FULL_TIME", "PART_TIME", "CONTRACT", "TEMPORARY", "INTERNSHIP", "OTHER"] | None = None
    company_name: str = Field(min_length=1, max_length=150)
    location: str | None = Field(default=None, max_length=150)
    start_date: date | None = None
    end_date: date | None = None
    currently_working: bool = False
    description: str | None = Field(default=None, max_length=2000)


class EmployeeEducationEntry(InputModel):
    school: str = Field(min_length=1, max_length=150)
    degree: str | None = Field(default=None, max_length=150)
    field_of_study: str | None = Field(default=None, max_length=150)
    start_date: date | None = None
    end_date: date | None = None
    grade: str | None = Field(default=None, max_length=80)
    activities: str | None = Field(default=None, max_length=1000)


class EmployeeProfileData(InputModel):
    """HR profile fields kept separate from the core login and directory identity."""

    business_unit: str | None = Field(default=None, max_length=120)
    organization_role: str | None = Field(default=None, max_length=120)
    personal_email: EmailStr | None = None
    business_function: str | None = Field(default=None, max_length=120)
    level: str | None = Field(default=None, max_length=80)
    ctc: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    bt_tenure: str | None = Field(default=None, max_length=80)
    aadhar_name: str | None = Field(default=None, max_length=150)
    aadhar_number: str | None = Field(default=None, max_length=32)
    pan_name: str | None = Field(default=None, max_length=150)
    pan_number: str | None = Field(default=None, max_length=20)
    engagement: Literal["CONTRACT", "FULL_TIME", "PART_TIME"] | None = None
    laptop_details: str | None = Field(default=None, max_length=500)
    work_location: str | None = Field(default=None, max_length=150)
    probation_period_days: int | None = Field(default=None, ge=0, le=3650)
    probation_end_date: date | None = None
    confirmation_date: date | None = None
    confirmation_status: Literal["PENDING", "CONFIRMED", "NOT_REQUIRED"] | None = None
    training_period_days: int | None = Field(default=None, ge=0, le=3650)
    actual_date_of_birth: date | None = None
    certified_date_of_birth: date | None = None
    gender: Literal["FEMALE", "MALE", "NON_BINARY", "OTHER", "PREFER_NOT_TO_SAY"] | None = None
    blood_group: Literal["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] | None = None
    emergency_contact: str | None = Field(default=None, max_length=32)
    emergency_contact_relationship: str | None = Field(default=None, max_length=80)
    marital_status: Literal["SINGLE", "MARRIED", "DIVORCED", "WIDOWED", "OTHER"] | None = None
    present_address: str | None = Field(default=None, max_length=1000)
    permanent_address: str | None = Field(default=None, max_length=1000)
    education_ug: str | None = Field(default=None, max_length=250)
    education_pg: str | None = Field(default=None, max_length=250)
    experience_history: list[EmployeeExperienceEntry] = Field(default_factory=list, max_length=50)
    education_history: list[EmployeeEducationEntry] = Field(default_factory=list, max_length=50)
    fathers_name: str | None = Field(default=None, max_length=150)
    spouse_name: str | None = Field(default=None, max_length=150)
    fathers_occupation: str | None = Field(default=None, max_length=150)
    spouse_occupation: str | None = Field(default=None, max_length=150)
    nationality: str | None = Field(default=None, max_length=80)
    religion: str | None = Field(default=None, max_length=80)
    community: str | None = Field(default=None, max_length=80)
    driving_license_number: str | None = Field(default=None, max_length=40)
    passport_number: str | None = Field(default=None, max_length=32)
    pf_eligible: bool | None = None
    pf_number: str | None = Field(default=None, max_length=32)
    uan_number: str | None = Field(default=None, max_length=32)
    esi_number: str | None = Field(default=None, max_length=32)
    bank_account_name: str | None = Field(default=None, max_length=150)
    bank_account_number: str | None = Field(default=None, max_length=40)
    bank_ifsc: str | None = Field(default=None, max_length=20)
    total_experience_years: Decimal | None = Field(default=None, ge=0, max_digits=5, decimal_places=2)
    relevant_experience_years: Decimal | None = Field(default=None, ge=0, max_digits=5, decimal_places=2)
    designation_at_joining: str | None = Field(default=None, max_length=120)
    referred_by: str | None = Field(default=None, max_length=150)
    food_preference: Literal["VEG", "NON_VEG"] | None = None
    date_of_exit: date | None = None

    @model_validator(mode="after")
    def _derive_probation_end(self) -> "EmployeeProfileData":
        return self


class EmployeeDocumentUpload(InputModel):
    filename: str = Field(min_length=1, max_length=255)
    content_type: Literal["application/pdf", "image/jpeg", "image/png"]
    content_base64: str = Field(min_length=1, max_length=7_000_000)


class EmployeeDocumentResponse(ORMModel):
    id: uuid.UUID
    document_type: Literal["AADHAR", "PAN"]
    filename: str
    content_type: str
    size_bytes: int
    created_at: datetime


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
    profile_data: EmployeeProfileData = Field(default_factory=EmployeeProfileData)
    aadhar_document: EmployeeDocumentUpload | None = None
    pan_document: EmployeeDocumentUpload | None = None

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.lower()

    @field_validator("role")
    @classmethod
    def _role_is_not_privileged(cls, value: UserRole) -> UserRole:
        if value not in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.TEAM_LEAD, UserRole.MANAGER):
            raise ValueError("role must be EMPLOYEE, CONSULTANT, ACCOUNTANT, TEAM_LEAD or MANAGER")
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
    profile_data: EmployeeProfileData | None = None
    aadhar_document: EmployeeDocumentUpload | None = None
    pan_document: EmployeeDocumentUpload | None = None

    @field_validator("role")
    @classmethod
    def _role_is_not_privileged(cls, value: UserRole | None) -> UserRole | None:
        if value is not None and value not in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.TEAM_LEAD, UserRole.MANAGER):
            raise ValueError("role must be EMPLOYEE, CONSULTANT, ACCOUNTANT, TEAM_LEAD or MANAGER")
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


class EmployeeAdminProfileResponse(ORMModel):
    employee_id: uuid.UUID
    profile_data: EmployeeProfileData
    documents: list[EmployeeDocumentResponse]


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
        if value not in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.TEAM_LEAD, UserRole.MANAGER):
            raise ValueError("role must be EMPLOYEE, CONSULTANT, ACCOUNTANT, TEAM_LEAD or MANAGER")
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
