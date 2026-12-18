"""Closes work sessions that an employee never closed themselves.

Two cases, both lazy (run on reads/writes, no background worker):

* Stale at midnight: a session still open when the organization's local day ends is closed at that local
  midnight, so "today" can never exceed 24 hours. The employee clocks in again on the new day.

* Offline (automatic mode only): when the organization has automatic clock-in enabled, the desktop app sends
  a heartbeat while the employee is clocked in. If the heartbeats stop for longer than the grace period (the
  laptop was shut down, slept or lost its network), the session is closed as of the LAST heartbeat, so time is
  not counted while the machine was off. If the same employee comes back the same day, the desktop app clocks
  them in again automatically (a fresh session), so the offline gap is excluded, not back-filled.
"""

import uuid
from datetime import UTC, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.attendance import WorkSession
from app.models.enums import SessionStatus
from app.repositories.attendance_repository import AttendanceRepository
from app.services import attendance_rules as rules_lib
from app.services.attendance_rules import AttendanceRules


def start_of_local_day(instant: datetime, rules: AttendanceRules) -> datetime:
    """Midnight (UTC instant) at the start of the organization's local day that contains ``instant``."""
    local_day = instant.astimezone(rules.tz).date()
    return datetime.combine(local_day, time.min, tzinfo=rules.tz).astimezone(UTC)


def end_of_local_day(instant: datetime, rules: AttendanceRules) -> datetime:
    """The next local midnight after ``instant`` (UTC instant)."""
    local_day = instant.astimezone(rules.tz).date() + timedelta(days=1)
    return datetime.combine(local_day, time.min, tzinfo=rules.tz).astimezone(UTC)


def _finalize_session(
    db: Session, repo: AttendanceRepository, rules: AttendanceRules, organization_id: uuid.UUID,
    session: WorkSession, boundary: datetime, *, auto_closed: bool,
) -> None:
    """Close one open session at ``boundary``: end a running break, recompute the day, mark presence offline."""
    boundary = max(boundary, session.clock_in_at)
    running = repo.active_break(session.id, lock=True)
    if running is not None:
        running.break_end_at = max(boundary, running.break_start_at)
        running.duration_seconds = rules_lib.duration_seconds(running.break_start_at, running.break_end_at)
        running.status = SessionStatus.COMPLETED
        db.flush()
    break_seconds = repo.completed_break_seconds(session.id)
    session.clock_out_at = boundary
    session.total_work_seconds = max(0, rules_lib.duration_seconds(session.clock_in_at, boundary) - break_seconds)
    session.status = SessionStatus.COMPLETED
    session.auto_closed = auto_closed
    db.flush()

    attendance = repo.get_attendance(organization_id, session.attendance_id)
    if attendance is not None:
        work, breaks = repo.attendance_totals(attendance.id)
        attendance.total_work_seconds = work
        attendance.total_break_seconds = breaks
        if attendance.last_clock_out is None or boundary > attendance.last_clock_out:
            attendance.last_clock_out = boundary
        attendance.status = rules_lib.classify(attendance.first_clock_in, work, False, rules)

    emp = repo.get_employee(organization_id, session.employee_id)
    if emp is not None and emp.user_id is not None:
        from app.models.presence import Presence, PresenceStatus

        pres = db.scalar(
            select(Presence).where(Presence.organization_id == organization_id, Presence.user_id == emp.user_id)
        )
        if pres is not None:
            pres.status = PresenceStatus.OFFLINE
            pres.is_camera_on = False
            pres.is_muted = True


def close_stale_sessions(
    db: Session, organization_id: uuid.UUID, rules: AttendanceRules, now: datetime,
    employee_id: uuid.UUID | None = None,
) -> int:
    """Close ACTIVE sessions that started before today's local midnight. Returns how many were closed."""
    stmt = (
        select(WorkSession)
        .where(
            WorkSession.organization_id == organization_id,
            WorkSession.status == SessionStatus.ACTIVE,
            WorkSession.clock_in_at < start_of_local_day(now, rules),
        )
        .with_for_update()
    )
    if employee_id is not None:
        stmt = stmt.where(WorkSession.employee_id == employee_id)
    sessions = db.scalars(stmt).all()
    if not sessions:
        return 0
    repo = AttendanceRepository(db)
    for session in sessions:
        boundary = max(min(end_of_local_day(session.clock_in_at, rules), now), session.clock_in_at)
        _finalize_session(db, repo, rules, organization_id, session, boundary, auto_closed=False)
    db.commit()
    return len(sessions)


def close_offline_sessions(
    db: Session, organization_id: uuid.UUID, rules: AttendanceRules, now: datetime, grace: timedelta,
    employee_id: uuid.UUID | None = None,
) -> int:
    """Automatic mode only: close ACTIVE sessions whose desktop heartbeat stopped more than ``grace`` ago,
    backdated to the last heartbeat. Returns how many were closed. A session that has never sent a heartbeat
    (no desktop signal at all) is left for the midnight close instead, so this can only shorten, never invent."""
    if not rules.auto_clock_in:
        return 0
    cutoff = now - grace
    stmt = (
        select(WorkSession)
        .where(
            WorkSession.organization_id == organization_id,
            WorkSession.status == SessionStatus.ACTIVE,
            WorkSession.last_heartbeat_at.is_not(None),
            WorkSession.last_heartbeat_at < cutoff,
        )
        .with_for_update()
    )
    if employee_id is not None:
        stmt = stmt.where(WorkSession.employee_id == employee_id)
    sessions = db.scalars(stmt).all()
    if not sessions:
        return 0
    repo = AttendanceRepository(db)
    for session in sessions:
        # The last heartbeat is when the machine was last known on; stop the clock there.
        _finalize_session(db, repo, rules, organization_id, session, session.last_heartbeat_at, auto_closed=True)
    db.commit()
    return len(sessions)
