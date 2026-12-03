import uuid
from datetime import datetime
from typing import Annotated

from pydantic import EmailStr, SecretStr, StringConstraints, field_validator, model_validator

from app.core.password_policy import check_password
from app.models.enums import UserRole
from app.schemas.common import InputModel, ORMModel

AdminName = Annotated[str, StringConstraints(min_length=1, max_length=120)]


class AdminCreate(InputModel):
    """Creates an organization ADMIN account inside the caller's organization."""

    full_name: AdminName
    email: EmailStr
    password: SecretStr
    is_active: bool = True

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str) -> str:
        return value.strip().lower()

    @field_validator("full_name")
    @classmethod
    def _clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("full_name is required")
        return cleaned

    @model_validator(mode="after")
    def _password_is_strong(self) -> "AdminCreate":
        check_password(self.password.get_secret_value(), self.email)
        return self


class AdminUpdate(InputModel):
    """Partial update for an organization ADMIN user."""

    full_name: AdminName | None = None
    email: EmailStr | None = None
    is_active: bool | None = None

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str | None) -> str | None:
        return value.strip().lower() if value is not None else None

    @field_validator("full_name")
    @classmethod
    def _clean_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("full_name cannot be empty")
        return cleaned

    @model_validator(mode="after")
    def _required_fields_not_null(self) -> "AdminUpdate":
        for field in ("full_name", "email", "is_active"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class AdminResponse(ORMModel):
    """Public view of an organization ADMIN account (never exposes secrets)."""

    id: uuid.UUID
    organization_id: uuid.UUID
    full_name: str | None
    email: str
    role: UserRole
    is_active: bool
    created_at: datetime
    updated_at: datetime
