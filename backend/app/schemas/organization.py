import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BeforeValidator, EmailStr, StringConstraints, field_validator, model_validator

from app.schemas.common import InputModel, ORMModel

def _normalise_slug(value: object) -> object:
    return value.strip().lower() if isinstance(value, str) else value


# Lower-cased *before* the pattern is checked, so "Acme-Corp" is accepted as "acme-corp".
Slug = Annotated[
    str,
    BeforeValidator(_normalise_slug),
    StringConstraints(min_length=2, max_length=63, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$"),
]
Phone = Annotated[str, StringConstraints(pattern=r"^\+?[0-9 ()\-]{6,32}$")]


class OrganizationResponse(ORMModel):
    id: uuid.UUID
    name: str
    slug: str
    email: str | None
    phone: str | None
    is_active: bool
    created_at: datetime
    updated_at: datetime


class OrganizationUpdate(InputModel):
    """What an ADMIN may change about their own organization.

    ``extra="forbid"`` means ``slug``, ``id``, ``organization_id`` or ``is_active`` in the body are
    rejected with 422 rather than ignored. Send ``null`` for ``email``/``phone`` to clear them.
    """

    name: Annotated[str, StringConstraints(min_length=1, max_length=255)] | None = None
    email: EmailStr | None = None
    phone: Phone | None = None

    @field_validator("email")
    @classmethod
    def _lower_email(cls, value: str | None) -> str | None:
        return value.lower() if value else value

    @model_validator(mode="after")
    def _name_not_null(self) -> "OrganizationUpdate":
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("name cannot be null")
        return self
