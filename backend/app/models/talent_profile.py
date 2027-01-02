import uuid

from sqlalchemy import ForeignKey, Index, JSON, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin


class TalentProfile(TimestampMixin, Base):
    """Organization-scoped Billion Talent candidate profile and saved form state."""

    __tablename__ = "talent_profiles"
    __table_args__ = (
        Index("ix_talent_profiles_org_updated", "organization_id", "updated_at"),
        Index("uq_talent_profiles_public_token_hash", "public_token_hash", unique=True),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="DRAFT")
    completed_level: Mapped[int] = mapped_column(default=0, nullable=False)
    data: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    public_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)


class TalentProfileAttachment(TimestampMixin, Base):
    """Encrypted private attachment associated with a candidate profile."""

    __tablename__ = "talent_profile_attachments"
    __table_args__ = (Index("ix_talent_profile_attachments_profile_org", "talent_profile_id", "organization_id"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    talent_profile_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("talent_profiles.id", ondelete="CASCADE"), nullable=False)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False)
    uploaded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="RESUME")
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(nullable=False)
    object_key: Mapped[str] = mapped_column(String(500), unique=True, nullable=False)

