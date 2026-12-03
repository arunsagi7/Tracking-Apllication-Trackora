import uuid
from datetime import datetime

from app.models.enums import UserRole
from app.schemas.common import ORMModel


class UserResponse(ORMModel):
    """Public user view. Deliberately has no password_hash field."""

    id: uuid.UUID
    organization_id: uuid.UUID
    email: str
    full_name: str | None = None
    role: UserRole
    is_active: bool
    created_at: datetime
    updated_at: datetime
