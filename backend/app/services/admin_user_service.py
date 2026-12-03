import uuid

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.core.security import hash_password
from app.models.enums import UserRole
from app.models.user import User
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.user_repository import UserRepository
from app.schemas.admin_user import AdminCreate, AdminUpdate


class AdminUserService:
    """Manages ADMIN accounts strictly inside the caller's own organization."""

    def __init__(self, db: Session, actor: User) -> None:
        self.db = db
        self.actor = actor
        self.organization_id = actor.organization_id
        self.users = UserRepository(db)
        self.employees = EmployeeRepository(db)

    def _get_admin(self, user_id: uuid.UUID) -> User:
        target = self.users.get_in_org(self.organization_id, user_id)
        if target is None or target.role != UserRole.ADMIN:
            raise NotFoundError("Admin not found")
        return target

    def list(self) -> list[User]:
        return self.users.list_admins(self.organization_id)

    def get_for_password_reset(self, user_id: uuid.UUID) -> User:
        return self._get_admin(user_id)

    def create(self, data: AdminCreate) -> User:
        if self.users.get_by_email(self.organization_id, data.email):
            raise ConflictError(f"A user with email '{data.email}' already exists in this organization")
        user = User(
            organization_id=self.organization_id,
            email=data.email,
            full_name=data.full_name,
            password_hash=hash_password(data.password.get_secret_value()),
            role=UserRole.ADMIN,
            is_active=data.is_active,
            email_verified_at=clock.utcnow(),
        )
        try:
            self.users.add(user)
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise ConflictError(f"A user with email '{data.email}' already exists in this organization") from exc
        return self._get_admin(user.id)

    def update(self, user_id: uuid.UUID, data: AdminUpdate) -> User:
        target = self._get_admin(user_id)
        changes = data.model_dump(exclude_unset=True)

        if changes.get("is_active") is False:
            if target.id == self.actor.id:
                raise BusinessRuleError("You cannot deactivate your own account.")
            if target.is_active and self.users.count_active_admins(self.organization_id) <= 1:
                raise BusinessRuleError("At least one active admin must remain in the organization.")

        new_email = changes.get("email")
        if new_email and new_email != target.email:
            if self.users.get_by_email(self.organization_id, new_email):
                raise ConflictError(f"A user with email '{new_email}' already exists in this organization")

        was_active = target.is_active
        for field, value in changes.items():
            setattr(target, field, value)
        if was_active and not target.is_active:
            target.token_version += 1

        try:
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise ConflictError("Email already exists in this organization") from exc
        return self._get_admin(user_id)

    def delete(self, user_id: uuid.UUID) -> None:
        target = self._get_admin(user_id)
        if target.id == self.actor.id:
            raise BusinessRuleError("You cannot delete your own account.")
        if target.is_active and self.users.count_active_admins(self.organization_id) <= 1:
            raise BusinessRuleError("At least one active admin must remain in the organization.")
        try:
            self.employees.clear_reports_to(self.organization_id, target.id)
            self.users.delete(target)
            self.db.commit()
        except IntegrityError:
            self.db.rollback()
            raise ConflictError(
                "This admin has activity or audit records and cannot be deleted. Set them to Inactive instead."
            ) from None
