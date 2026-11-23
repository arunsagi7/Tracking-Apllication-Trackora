import uuid
from datetime import datetime
from typing import Annotated

from pydantic import StringConstraints, model_validator

from app.schemas.common import InputModel, ORMModel

DepartmentName = Annotated[str, StringConstraints(min_length=1, max_length=120)]


class DepartmentCreate(InputModel):
    name: DepartmentName
    description: str | None = None


class DepartmentUpdate(InputModel):
    """Partial update: only fields that are sent are changed."""

    name: DepartmentName | None = None
    description: str | None = None

    @model_validator(mode="after")
    def _name_not_null(self) -> "DepartmentUpdate":
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("name cannot be null")
        return self


class DepartmentResponse(ORMModel):
    id: uuid.UUID
    organization_id: uuid.UUID
    name: str
    description: str | None
    created_at: datetime
    # Number of employees currently assigned (computed by the service, not stored).
    employee_count: int = 0
