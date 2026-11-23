import uuid
from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.repositories.pagination import count_rows


class OrganizationRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def get(self, organization_id: uuid.UUID) -> Organization | None:
        return self.db.get(Organization, organization_id)

    def get_by_slug(self, slug: str) -> Organization | None:
        return self.db.scalar(select(Organization).where(Organization.slug == slug))

    def list(self, offset: int, limit: int) -> tuple[Sequence[Organization], int]:
        stmt = select(Organization)
        total = count_rows(self.db, stmt)
        items = self.db.scalars(
            stmt.order_by(Organization.created_at.desc(), Organization.id).offset(offset).limit(limit)
        ).all()
        return items, total

    def add(self, organization: Organization) -> Organization:
        self.db.add(organization)
        self.db.flush()
        return organization
