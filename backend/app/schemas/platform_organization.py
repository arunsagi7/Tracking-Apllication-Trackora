"""Schemas for Platform SUPER_ADMIN organization management."""

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Annotated

from pydantic import EmailStr, Field, StringConstraints, field_validator

from app.schemas.common import InputModel, ORMModel
from app.schemas.organization import Phone, Slug


class PlatformOrganizationStatus(StrEnum):
    ACTIVE = "ACTIVE"
    SUSPENDED = "SUSPENDED"
    PENDING = "PENDING"


class AdminSummary(ORMModel):
    id: uuid.UUID
    name: str | None = None
    email: str
    phone: str | None = None


class DepartmentSummary(ORMModel):
    id: uuid.UUID
    name: str
    employee_count: int = 0


class PlatformOrganizationItem(ORMModel):
    id: uuid.UUID
    name: str
    slug: str
    email: str | None = None
    phone: str | None = None
    country: str | None = None
    timezone: str = "UTC"
    is_active: bool
    status: str
    created_at: datetime
    updated_at: datetime
    employee_count: int = 0
    department_count: int = 0
    admin: AdminSummary | None = None


class PlatformOrganizationSummary(ORMModel):
    total_organizations: int = 0
    active_organizations: int = 0
    suspended_organizations: int = 0
    pending_organizations: int = 0


class PlatformOrganizationListResponse(ORMModel):
    items: list[PlatformOrganizationItem]
    total: int
    page: int
    page_size: int
    summary: PlatformOrganizationSummary


class PlatformOrganizationCreate(InputModel):
    # Section A - Organization Details
    name: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    slug: Slug
    email: EmailStr
    phone: Phone | None = None
    country: Annotated[str, StringConstraints(max_length=100)] | None = None
    timezone: Annotated[str, StringConstraints(min_length=1, max_length=64)] = "UTC"

    # Section B - Initial Organization Administrator
    admin_full_name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    admin_email: EmailStr
    admin_phone: Phone | None = None

    # Section C - Account Configuration
    status: PlatformOrganizationStatus = PlatformOrganizationStatus.PENDING

    @field_validator("email", "admin_email")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.strip().lower()

    @field_validator("name", "admin_full_name")
    @classmethod
    def _clean_string(cls, value: str) -> str:
        return value.strip()


class PlatformOrganizationCreateResponse(ORMModel):
    organization: PlatformOrganizationItem
    temporary_password: str


class PlatformOrganizationUpdate(InputModel):
    name: Annotated[str, StringConstraints(min_length=1, max_length=255)] | None = None
    email: EmailStr | None = None
    phone: Phone | None = None
    country: Annotated[str, StringConstraints(max_length=100)] | None = None
    timezone: Annotated[str, StringConstraints(min_length=1, max_length=64)] | None = None

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str | None) -> str | None:
        return value.strip().lower() if value else None


class PlatformOrganizationStatusUpdate(InputModel):
    status: PlatformOrganizationStatus
    reason: Annotated[str, StringConstraints(max_length=500)] | None = None


class AccountHistoryEntry(ORMModel):
    id: str
    action: str
    description: str
    timestamp: datetime
    actor: str


class PlatformOrganizationDetail(PlatformOrganizationItem):
    departments: list[DepartmentSummary] = Field(default_factory=list)
    last_activity_at: datetime | None = None
    account_history: list[AccountHistoryEntry] = Field(default_factory=list)


# ---- Platform dashboard (aggregates only: counts, never employee names or activity) ---------------------------
class PlatformOrgPod(ORMModel):
    id: uuid.UUID
    name: str
    slug: str
    status: str
    employee_count: int = 0
    department_count: int = 0
    working_now: int = 0  # employees with an open work session and not on a break


class PlatformSignupDay(ORMModel):
    date: str  # YYYY-MM-DD (UTC)
    count: int


class PlatformOverviewResponse(ORMModel):
    summary: PlatformOrganizationSummary
    total_employees: int = 0
    total_departments: int = 0
    working_now: int = 0
    on_break_now: int = 0
    organizations: list[PlatformOrgPod] = Field(default_factory=list)  # largest first, at most 12
    signups: list[PlatformSignupDay] = Field(default_factory=list)  # organizations created per day, last 14 days
    recent: list[PlatformOrgPod] = Field(default_factory=list)  # newest first, at most 5
