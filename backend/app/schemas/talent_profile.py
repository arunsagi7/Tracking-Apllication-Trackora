import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class TalentProfileWrite(BaseModel):
    data: dict[str, Any] = Field(default_factory=dict)
    completed_level: int = Field(default=0, ge=0, le=3)
    status: Literal["DRAFT", "SUBMITTED"] = "DRAFT"


class TalentProfileResponse(BaseModel):
    id: uuid.UUID
    status: str
    completed_level: int
    data: dict[str, Any]
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class TalentProfileAttachmentUpload(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    content_base64: str = Field(min_length=1, max_length=14_000_000)


class TalentProfileAttachmentResponse(BaseModel):
    id: uuid.UUID
    kind: str
    filename: str
    content_type: str
    size_bytes: int
    created_at: datetime

    model_config = {"from_attributes": True}


class PublicApplicationCreate(BaseModel):
    data: dict[str, Any]
    completed_level: int = Field(default=1, ge=1, le=3)


class PublicApplicationUpdate(BaseModel):
    data: dict[str, Any]
    completed_level: int = Field(ge=1, le=3)


class PublicApplicationCreated(BaseModel):
    profile: TalentProfileResponse
    application_token: str


class PublicOrganizationResponse(BaseModel):
    name: str
    slug: str
