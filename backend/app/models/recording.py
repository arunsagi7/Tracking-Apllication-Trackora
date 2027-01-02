"""Work-session screen recordings, in short segments. The video is in object storage, encrypted; only its details are here."""

import uuid
from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey, ForeignKeyConstraint, Index, Integer, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin

PENDING, READY = "PENDING", "READY"


class Recording(CreatedAtMixin, Base):
    __tablename__ = "recordings"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_recording_employee_org",
        ),
        UniqueConstraint("employee_id", "client_id", name="uq_recording_employee_client"),
        Index("ix_recording_org_started", "organization_id", "started_at"),
        Index("ix_recording_session_started", "work_session_id", "started_at"),
        Index("ix_recording_ended", "ended_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    client_id: Mapped[uuid.UUID] = mapped_column(Uuid)  # chosen by the desktop app, so a repeated upload is not stored twice
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    work_session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_sessions.id"))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    duration_seconds: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16))  # PENDING until the upload is confirmed, then READY
    object_key: Mapped[str] = mapped_column(String(255), unique=True)
    size_bytes: Mapped[int] = mapped_column(BigInteger)  # encrypted size
    policy_version: Mapped[str] = mapped_column(String(32))  # the policy the employee had accepted


class RecordingAccessEvent(Base):
    """Who played or deleted which recording. Kept after the recording is gone, so it has no foreign key to it."""

    __tablename__ = "recording_access_events"
    __table_args__ = (Index("ix_recording_access_org_time", "organization_id", "occurred_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"))
    recording_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    action: Mapped[str] = mapped_column(String(16))  # VIEWED | DELETED
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
