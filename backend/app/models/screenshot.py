"""Work-session screenshots. The picture itself is in object storage, encrypted; only its details are stored here."""

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, ForeignKeyConstraint, Index, Integer, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin


class Screenshot(CreatedAtMixin, Base):
    __tablename__ = "screenshots"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_screenshot_employee_org",
        ),
        Index("ix_screenshot_org_captured", "organization_id", "captured_at"),
        Index("ix_screenshot_employee_captured", "employee_id", "captured_at"),
        Index("ix_screenshot_captured", "captured_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    work_session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_sessions.id"))
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))  # server clock
    object_key: Mapped[str] = mapped_column(String(255), unique=True)
    size_bytes: Mapped[int] = mapped_column(Integer)
    policy_version: Mapped[str] = mapped_column(String(32))  # the policy the employee had accepted


class ScreenshotAccessEvent(Base):
    """Who opened or deleted which screenshot. Kept after the screenshot is gone, so it has no foreign key to it."""

    __tablename__ = "screenshot_access_events"
    __table_args__ = (Index("ix_screenshot_access_org_time", "organization_id", "occurred_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"))
    screenshot_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    action: Mapped[str] = mapped_column(String(16))  # VIEWED | DELETED
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
