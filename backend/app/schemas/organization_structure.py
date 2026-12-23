import uuid
from typing import Literal

from pydantic import Field

from app.schemas.common import InputModel, ORMModel

OrganizationStructureCategory = Literal["ROLE", "BUSINESS_UNIT", "FUNCTION"]


class OrganizationStructureOptionCreate(InputModel):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)


class OrganizationStructureOptionUpdate(InputModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)


class OrganizationStructureOptionResponse(ORMModel):
    id: uuid.UUID
    category: OrganizationStructureCategory
    name: str
    description: str | None

