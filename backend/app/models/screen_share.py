"""Consent-based live screen sharing (control plane only; video travels through LiveKit, never through this API).

A CONSENT request moves PENDING -> APPROVED (employee said yes) -> ACTIVE (employee's app is publishing) -> ENDED.
A DIRECT request (organization authorization + policy v4, no per-request answer) starts as APPROVED.
It can also end as REJECTED, EXPIRED or CANCELLED. At most one request per employee is open at a time.
Nothing about the video itself is stored. ``screen_share_audit_events`` is an append-only log of who did what.
"""

import uuid
from datetime import datetime

from datetime import date

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKeyConstraint, Index, String, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin

OPEN_STATUSES = ("PENDING", "APPROVED", "ACTIVE")


class ScreenShareRequest(CreatedAtMixin, Base):
    __tablename__ = "screen_share_requests"
    __table_args__ = (
        ForeignKeyConstraint(["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
                             name="fk_screen_share_employee_org"),
        ForeignKeyConstraint(["work_session_id", "organization_id"], ["work_sessions.id", "work_sessions.organization_id"],
                             name="fk_screen_share_session_org"),
        Index("uq_screen_share_one_open_per_employee", "employee_id", unique=True,
              postgresql_where=text("status IN ('PENDING','APPROVED','ACTIVE')")),
        Index("ix_screen_share_org_status", "organization_id", "status"),
        ForeignKeyConstraint(["authorization_id"], ["live_monitoring_authorizations.id"],
                             name="fk_screen_share_authorization"),
        CheckConstraint("mode IN ('CONSENT','DIRECT')", name="mode_valid"),
        # A direct view always carries the viewer's reason (shown to the employee and kept in the log).
        CheckConstraint("mode <> 'DIRECT' OR reason IS NOT NULL", name="direct_needs_reason"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    work_session_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    requested_by_user_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    status: Mapped[str] = mapped_column(String(16))
    room_name: Mapped[str] = mapped_column(String(64), unique=True)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))  # answer deadline, then start deadline
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    end_reason: Mapped[str | None] = mapped_column(String(32))
    policy_version: Mapped[str | None] = mapped_column(String(32))  # policy the employee had accepted when approving
    mode: Mapped[str] = mapped_column(String(8), server_default=text("'CONSENT'"), default="CONSENT")
    reason: Mapped[str | None] = mapped_column(String(500))          # mandatory for DIRECT: why the viewer looks
    authorization_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # the organization authorization relied on
    department_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)     # the employee's department when requested


class ScreenShareAuditEvent(CreatedAtMixin, Base):
    __tablename__ = "screen_share_audit_events"
    __table_args__ = (
        ForeignKeyConstraint(["request_id"], ["screen_share_requests.id"], name="fk_screen_share_audit_request"),
        Index("ix_screen_share_audit_org_time", "organization_id", "occurred_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    request_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # None = the system (expiry, clock-out ...)
    event_type: Mapped[str] = mapped_column(String(24))
    detail: Mapped[str | None] = mapped_column(String(64))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class DesktopPresence(Base):
    """When the employee's desktop app last contacted the server (used for the Online / Offline state)."""

    __tablename__ = "desktop_presence"
    __table_args__ = (
        ForeignKeyConstraint(["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
                             name="fk_desktop_presence_employee_org", ondelete="CASCADE"),
    )

    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class LiveMonitoringAuthorization(CreatedAtMixin, Base):
    """An organization's documented authorization for admin-direct live monitoring.

    At most one is open (not revoked) per organization. It takes effect at ``effective_at``, which is never earlier
    than the notice period after ``notice_published_at``. Revoking it ends every direct view at once. Rows are never
    deleted: together they are the organization's authorization history.
    """

    __tablename__ = "live_monitoring_authorizations"
    __table_args__ = (
        ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_live_monitoring_auth_org"),
        Index("uq_live_monitoring_auth_one_open_per_org", "organization_id", unique=True,
              postgresql_where=text("revoked_at IS NULL")),
        CheckConstraint("effective_at > notice_published_at", name="effective_after_notice"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    policy_version: Mapped[str] = mapped_column(String(32))
    authorization_reference: Mapped[str] = mapped_column(String(120))  # e.g. board / HR decision number
    legal_review_reference: Mapped[str] = mapped_column(String(200))   # who reviewed, document reference
    legal_review_approved_on: Mapped[date] = mapped_column(Date)
    approved_by_user_id: Mapped[uuid.UUID] = mapped_column(Uuid)        # the SUPER_ADMIN who recorded it
    notice_published_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    effective_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_by_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    revocation_reason: Mapped[str | None] = mapped_column(String(200))
