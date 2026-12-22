"""Analytics configuration (Step 13): admin-defined application categories and the classification policy.


Nothing is classified as "productive" or "unproductive" by default. An application has a category only
when an organization administrator assigns one, and the administrator's written policy explains how the
organization uses those categories.
"""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, LargeBinary, String, Text, UniqueConstraint, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin


class ApplicationCategory(TimestampMixin, Base):
    __tablename__ = "application_categories"
    __table_args__ = (
        UniqueConstraint("organization_id", "app_key", name="uq_app_category_org_app"),
        Index("ix_app_category_org", "organization_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"))
    app_key: Mapped[str] = mapped_column(String(255))  # lower-cased application name
    app_name: Mapped[str] = mapped_column(String(255))  # as the administrator typed it
    category: Mapped[str] = mapped_column(String(60))
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class AnalyticsSettings(Base):
    __tablename__ = "analytics_settings"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), unique=True
    )
    classification_policy: Mapped[str] = mapped_column(Text, default="", server_default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class ApplicationIcon(TimestampMixin, Base):
    """The icon and product name built into an application's program file, sent once by a desktop app.

    It describes the application, not the person: no window, screen or file content is involved.
    The first upload for an application is kept, so one PC cannot replace an icon others already see.
    """

    __tablename__ = "application_icons"
    __table_args__ = (
        UniqueConstraint("organization_id", "app_key", name="uq_app_icon_org_app"),
        Index("ix_app_icon_org", "organization_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"))
    app_key: Mapped[str] = mapped_column(String(255))  # lower-cased process name, as in activity events
    app_name: Mapped[str] = mapped_column(String(255))
    display_name: Mapped[str | None] = mapped_column(String(120))
    icon_png: Mapped[bytes] = mapped_column(LargeBinary)
    uploaded_by_employee_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("employees.id", ondelete="SET NULL"))
