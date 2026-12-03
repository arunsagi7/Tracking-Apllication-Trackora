import uuid
from typing import TYPE_CHECKING

from datetime import datetime

from sqlalchemy import DateTime, Enum, ForeignKey, Integer, String, UniqueConstraint, Uuid, false, text, true
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base
from app.models.enums import UserRole
from app.models.mixins import TimestampMixin

if TYPE_CHECKING:
    from app.models.employee import Employee
    from app.models.organization import Organization


class User(TimestampMixin, Base):
    """A login identity inside one organization."""

    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("organization_id", "email", name="uq_users_org_email"),
        # Target for composite foreign keys that must stay inside one organization.
        UniqueConstraint("id", "organization_id", name="uq_users_id_org"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id"), index=True
    )
    email: Mapped[str] = mapped_column(String(320))
    full_name: Mapped[str | None] = mapped_column(String(120))
    password_hash: Mapped[str | None] = mapped_column(String(255))
    role: Mapped[UserRole] = mapped_column(
        Enum(UserRole, name="user_role"), default=UserRole.EMPLOYEE
    )
    is_active: Mapped[bool] = mapped_column(default=True, server_default=true())
    # Bumped on password change/reset: every access token carries the version it was issued
    # under, so all older tokens stop working at once.
    token_version: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    # Multi-factor authentication (admin TOTP). The secret is stored encrypted (AES-256-GCM); it is never
    # read or logged in clear. mfa_enabled stays false until the user activates MFA with a valid code.
    mfa_enabled: Mapped[bool] = mapped_column(default=False, server_default=false())
    mfa_secret: Mapped[str | None] = mapped_column(String(512))  # Base64(nonce || ciphertext+tag), or None
    mfa_enrolled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Email verification (Phase C2): NULL = not verified. Existing rows are backfilled to verified by the
    # migration so enabling REQUIRE_EMAIL_VERIFICATION never locks out current accounts.
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    organization: Mapped["Organization"] = relationship(back_populates="users")
    employee: Mapped["Employee | None"] = relationship(
        back_populates="user", foreign_keys="Employee.user_id", uselist=False
    )
