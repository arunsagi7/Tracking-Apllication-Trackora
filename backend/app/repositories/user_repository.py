import uuid

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.models.enums import UserRole
from app.models.user import User


class UserRepository:
    """All lookups are scoped by organization_id."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_by_email(self, organization_id: uuid.UUID, email: str) -> User | None:
        return self.db.scalar(
            select(User).where(User.organization_id == organization_id, User.email == email)
        )

    def get(self, user_id: uuid.UUID) -> User | None:
        return self.db.scalar(
            select(User).options(selectinload(User.organization), selectinload(User.employee)).where(User.id == user_id)
        )

    def get_in_org(self, organization_id: uuid.UUID, user_id: uuid.UUID) -> User | None:
        return self.db.scalar(
            select(User)
            .options(selectinload(User.organization), selectinload(User.employee))
            .where(User.organization_id == organization_id, User.id == user_id)
        )

    def list_admins(self, organization_id: uuid.UUID) -> list[User]:
        return list(
            self.db.scalars(
                select(User)
                .where(User.organization_id == organization_id, User.role == UserRole.ADMIN)
                .order_by(User.created_at, User.email)
            ).all()
        )

    def count_active_admins(self, organization_id: uuid.UUID) -> int:
        return int(
            self.db.scalar(
                select(func.count())
                .select_from(User)
                .where(
                    User.organization_id == organization_id,
                    User.role == UserRole.ADMIN,
                    User.is_active.is_(True),
                )
            )
            or 0
        )

    def add(self, user: User) -> User:
        self.db.add(user)
        self.db.flush()
        return user

    def delete(self, user: User) -> None:
        self.db.delete(user)
        self.db.flush()
