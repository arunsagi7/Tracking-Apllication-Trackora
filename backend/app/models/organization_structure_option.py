import uuid

from sqlalchemy import ForeignKey, Index, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin


class OrganizationStructureOption(CreatedAtMixin, Base):
    """Organization-owned dropdown value for HR roles, business units and functions."""

    __tablename__ = "organization_structure_options"
    __table_args__ = (
        UniqueConstraint("organization_id", "category", "name", name="uq_org_structure_category_name"),
        Index("ix_org_structure_org_category", "organization_id", "category"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"))
    category: Mapped[str] = mapped_column(String(30))
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str | None] = mapped_column(Text)
