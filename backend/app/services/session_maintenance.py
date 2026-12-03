"""Closes work sessions that were left open past local midnight.

An employee who forgets to clock out must not keep accumulating work time for days. A session still open
when the organization's local day ends is closed at that local midnight (any running break is ended there
too), so "today" can never exceed 24 hours and the next day starts from zero. The employee simply clocks in
again. The check is cheap (one indexed query) and runs whenever attendance, status or analytics are read or
changed, so no background worker is needed.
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
                select(Presence).where(
                    Presence.organization_id == organization_id, Presence.user_id == emp.user_id
                )
            )
            if pres is not None:
                pres.status = PresenceStatus.OFFLINE
                pres.is_camera_on = False
                pres.is_muted = True
    db.commit()
    return len(sessions)
