"""Attendance, work sessions, break sessions and per-organization attendance rules.

Integrity that the database itself enforces (not only the application):
* one attendance row per employee per day            (uq_attendance_org_employee_date)
* at most ONE active work session per employee       (partial unique index)
* at most ONE active break per work session          (partial unique index)
* every row points to an employee/attendance/session of the SAME organization
  (composite foreign keys, the same pattern as employees -> users/departments)
* durations are never negative and a clock-out is never before its clock-in
All timestamps are timezone-aware and stored in UTC.
"""

import uuid
from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    Time,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base
from app.models.enums import AttendanceStatus, SessionStatus
from app.models.mixins import CreatedAtMixin, TimestampMixin


class OrganizationAttendanceSettings(TimestampMixin, Base):
    """Working-time rules of one organization (one row at most; defaults apply when absent)."""

    __tablename__ = "organization_attendance_settings"
    __table_args__ = (
        CheckConstraint("grace_period_minutes BETWEEN 0 AND 240", name="ck_att_settings_grace"),
        CheckConstraint("half_day_min_hours BETWEEN 0 AND 24", name="ck_att_settings_half_day"),
        CheckConstraint("expected_start_time < expected_end_time", name="ck_att_settings_hours"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"), unique=True)
    timezone: Mapped[str] = mapped_column(String(64), default="UTC", server_default="UTC")
    # ISO-style weekday numbers as in Python's date.weekday(): Monday=0 ... Sunday=6.
    working_days: Mapped[list[int]] = mapped_column(
        ARRAY(SmallInteger), default=lambda: [0, 1, 2, 3, 4], server_default=text("'{0,1,2,3,4}'")
    )
    expected_start_time: Mapped[time] = mapped_column(Time, default=time(9, 0), server_default="09:00")
    expected_end_time: Mapped[time] = mapped_column(Time, default=time(18, 0), server_default="18:00")
    grace_period_minutes: Mapped[int] = mapped_column(Integer, default=15, server_default=text("15"))
    half_day_min_hours: Mapped[Decimal] = mapped_column(
        Numeric(4, 2), default=Decimal("4.0"), server_default=text("4.0")
    )
    # When true, the desktop app clocks an employee in automatically on open (server-authoritative,
    # org-wide). Off by default; only an organization ADMIN can enable it. The employee is still
    # signed in and must have accepted the monitoring policy; a manual clock-out stays in effect for
    # the rest of the organization's local day.
    auto_clock_in_enabled: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class Attendance(TimestampMixin, Base):
    """One employee's attendance for one calendar day (in the organization's time zone)."""

    __tablename__ = "attendance"
    __table_args__ = (
        UniqueConstraint(
            "organization_id", "employee_id", "attendance_date", name="uq_attendance_org_employee_date"
        ),
        UniqueConstraint("id", "organization_id", name="uq_attendance_id_org"),
        ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_attendance_employee_org",
        ),
        CheckConstraint("total_work_seconds >= 0 AND total_break_seconds >= 0", name="ck_attendance_totals"),
        Index("ix_attendance_org_date", "organization_id", "attendance_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    attendance_date: Mapped[date] = mapped_column(Date)
    status: Mapped[AttendanceStatus] = mapped_column(Enum(AttendanceStatus, name="attendance_status"))
    first_clock_in: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_clock_out: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    total_work_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    total_break_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    notes: Mapped[str | None] = mapped_column(Text)

    sessions: Mapped[list["WorkSession"]] = relationship(
        back_populates="attendance", order_by="WorkSession.clock_in_at",
        foreign_keys="WorkSession.attendance_id", overlaps="attendance",
    )


class WorkSession(TimestampMixin, Base):
    """One clock-in -> clock-out period. ``total_work_seconds`` is NET of completed breaks."""

    __tablename__ = "work_sessions"
    __table_args__ = (
        UniqueConstraint("id", "organization_id", name="uq_work_sessions_id_org"),
        ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_work_sessions_employee_org",
        ),
        ForeignKeyConstraint(
            ["attendance_id", "organization_id"], ["attendance.id", "attendance.organization_id"],
            name="fk_work_sessions_attendance_org",
        ),
        CheckConstraint("total_work_seconds >= 0", name="ck_work_sessions_total"),
        CheckConstraint("clock_out_at IS NULL OR clock_out_at >= clock_in_at", name="ck_work_sessions_order"),
        CheckConstraint(
            "(status = 'ACTIVE') = (clock_out_at IS NULL)", name="ck_work_sessions_status_matches_clock_out"
        ),
        # The race-proof rule: a second ACTIVE session for the same employee is rejected by PostgreSQL.
        Index(
            "uq_work_sessions_one_active_per_employee", "employee_id", unique=True,
            postgresql_where=text("status = 'ACTIVE'"),
        ),
        Index("ix_work_sessions_attendance", "attendance_id"),
        Index("ix_work_sessions_org_employee_in", "organization_id", "employee_id", "clock_in_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    attendance_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    clock_in_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    clock_out_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[SessionStatus] = mapped_column(
        Enum(SessionStatus, name="session_status"), default=SessionStatus.ACTIVE
    )
    total_work_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    # Desktop "still on" heartbeat (automatic mode). When it stops for longer than the grace period the
    # session is auto-closed as of this time, so time is not counted while the machine is off.
    last_heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # True when the session was closed automatically (midnight is not auto; an offline close is). The desktop
    # app uses this to decide it may clock the employee back in on its own when they return the same day.
    auto_closed: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))

    attendance: Mapped["Attendance"] = relationship(back_populates="sessions", foreign_keys=[attendance_id, organization_id], overlaps="sessions")
    breaks: Mapped[list["BreakSession"]] = relationship(
        back_populates="work_session", order_by="BreakSession.break_start_at",
        foreign_keys="BreakSession.work_session_id", overlaps="work_session",
    )


class BreakSession(CreatedAtMixin, Base):
    __tablename__ = "break_sessions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_break_sessions_employee_org",
        ),
        ForeignKeyConstraint(
            ["work_session_id", "organization_id"], ["work_sessions.id", "work_sessions.organization_id"],
            name="fk_break_sessions_session_org",
        ),
        CheckConstraint("duration_seconds >= 0", name="ck_break_sessions_duration"),
        CheckConstraint("break_end_at IS NULL OR break_end_at >= break_start_at", name="ck_break_sessions_order"),
        CheckConstraint(
            "(status = 'ACTIVE') = (break_end_at IS NULL)", name="ck_break_sessions_status_matches_end"
        ),
        # At most ONE active break per work session, enforced by PostgreSQL.
        Index(
            "uq_break_sessions_one_active_per_session", "work_session_id", unique=True,
            postgresql_where=text("status = 'ACTIVE'"),
        ),
        Index("ix_break_sessions_session", "work_session_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    work_session_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    break_start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    break_end_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    duration_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    status: Mapped[SessionStatus] = mapped_column(
        Enum(SessionStatus, name="session_status"), default=SessionStatus.ACTIVE
    )

    work_session: Mapped["WorkSession"] = relationship(back_populates="breaks", foreign_keys=[work_session_id, organization_id], overlaps="breaks")
