import uuid

from sqlalchemy import Row, select
from sqlalchemy.orm import Session

from app.models.employee import Employee
from app.models.presence import Presence
from app.models.user import User


class PresenceRepository:
    """Every query is scoped to one organization (tenant isolation)."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_for_user(self, organization_id: uuid.UUID, user_id: uuid.UUID) -> Presence | None:
        return self.db.scalar(
            select(Presence).where(Presence.organization_id == organization_id, Presence.user_id == user_id)
        )

    def add(self, presence: Presence) -> Presence:
        self.db.add(presence)
        self.db.flush()
        return presence

    def list_with_user(self, organization_id: uuid.UUID) -> list[Row]:
        stmt = (
            select(Presence, Employee.first_name, Employee.last_name, User.full_name, User.email, User.role)
            .join(User, Presence.user_id == User.id)
            .outerjoin(Employee, User.id == Employee.user_id)
            .where(Presence.organization_id == organization_id)
            .order_by(Employee.first_name, User.full_name, User.email)
        )
        return list(self.db.execute(stmt).all())

    def row_for_user(self, organization_id: uuid.UUID, user_id: uuid.UUID) -> Row | None:
        stmt = (
            select(Presence, Employee.first_name, Employee.last_name, User.full_name, User.email, User.role)
            .join(User, Presence.user_id == User.id)
            .outerjoin(Employee, User.id == Employee.user_id)
            .where(Presence.organization_id == organization_id, Presence.user_id == user_id)
        )
        return self.db.execute(stmt).first()
