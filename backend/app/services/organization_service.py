import uuid
from collections.abc import Sequence

from sqlalchemy.orm import Session

from app.core.exceptions import NotFoundError
from app.models.organization import Organization
from app.repositories.organization_repository import OrganizationRepository
from app.schemas.organization import OrganizationUpdate


class OrganizationService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = OrganizationRepository(db)

    def get(self, organization_id: uuid.UUID) -> Organization:
        organization = self.repo.get(organization_id)
        if organization is None:
            raise NotFoundError("Organization not found")
        return organization

    def list(self, offset: int, limit: int) -> tuple[Sequence[Organization], int]:
        return self.repo.list(offset, limit)

    def update(self, organization_id: uuid.UUID, data: OrganizationUpdate) -> Organization:
        """Changes only name, email and phone. The caller passes the id of THEIR OWN organization
        (taken from the authenticated user, never from the request body)."""
        organization = self.get(organization_id)
        for field, value in data.model_dump(exclude_unset=True).items():
            setattr(organization, field, value)
        self.db.commit()
        return organization
