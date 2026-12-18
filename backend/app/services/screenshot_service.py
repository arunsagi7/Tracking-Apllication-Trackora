"""Work-session screenshots.

Checked by the server on every upload, never trusted from the desktop app: screenshots are on for the organization, the
employee accepted a policy version that discloses them, is clocked in and is not on a break, and the interval passed.
Only administrators can open a picture, and every opening is logged.
"""

import base64
import binascii
import logging
import uuid
from datetime import UTC, date, datetime, time, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core import clock, monitoring_policy
from app.core.config import get_settings
from app.core.exceptions import BusinessRuleError, ForbiddenError, NotFoundError, TooManyRequestsError
from app.integrations import storage
from app.models.attendance import WorkSession
from app.models.employee import Employee
from app.models.screenshot import Screenshot, ScreenshotAccessEvent
from app.models.user import User
from app.repositories.attendance_repository import AttendanceRepository
from app.repositories.pagination import count_rows
from app.schemas.screenshot import MAX_SCREENSHOT_BYTES, ScreenshotResponse, ScreenshotSettings, ScreenshotStatus
from app.services import attendance_rules as rules_lib
from app.services import live_monitoring
from app.services.session_maintenance import close_stale_sessions

log = logging.getLogger("trackora.screenshots")
PURGE_BATCH = 50
EARLY = timedelta(seconds=15)  # a desktop timer may fire slightly early

_REASONS = {
    "SCREENSHOTS_OFF": "Screenshots are not switched on for this organization",
    "POLICY_NOT_ACCEPTED": "The employee has not accepted a monitoring policy that covers screenshots",
    "NOT_CLOCKED_IN": "Screenshots are taken only during a work session",
    "ON_BREAK": "Screenshots are not taken during a break",
}


def purge_expired(db: Session, limit: int = PURGE_BATCH) -> int:
    """Delete screenshots past the retention period: the stored picture first, then its row.

    If the storage is unreachable the row stays, so the picture is tried again instead of being forgotten there.
    """
    cutoff = clock.utcnow() - timedelta(days=get_settings().SCREENSHOT_RETENTION_DAYS)
    rows = db.scalars(select(Screenshot).where(Screenshot.captured_at < cutoff)
                      .order_by(Screenshot.captured_at).limit(limit).with_for_update(skip_locked=True)).all()
    removed = 0
    for row in rows:
        try:
            storage.delete(row.object_key)
        except storage.StorageError:
            log.warning("Expired screenshots could not be deleted; they will be tried again")
            break
        db.delete(row)
        removed += 1
    db.commit()
    return removed


class ScreenshotService:
    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.attendance = AttendanceRepository(db)

    def _rules(self) -> rules_lib.AttendanceRules:
        return rules_lib.rules_from_settings(self.attendance.get_settings(self.organization_id))

    def settings(self) -> ScreenshotSettings:
        s = get_settings()
        return ScreenshotSettings(enabled=live_monitoring.screenshots_on(self.db, self.organization_id),
                                  interval_minutes=s.SCREENSHOT_INTERVAL_MINUTES,
                                  retention_days=s.SCREENSHOT_RETENTION_DAYS)

    # ---- employee (desktop app) ----------------------------------------------------------------
    def _check(self, employee: Employee, now: datetime) -> tuple[str, WorkSession | None, str]:
        """(reason, open work session, accepted policy version). Reason "OK" means a screenshot may be taken."""
        if not live_monitoring.screenshots_on(self.db, self.organization_id):
            return "SCREENSHOTS_OFF", None, ""
        acceptance = live_monitoring.valid_acceptance(self.db, self.organization_id, employee.id)
        if acceptance is None or not monitoring_policy.covers_screenshots(acceptance.policy_version):
            return "POLICY_NOT_ACCEPTED", None, ""
        close_stale_sessions(self.db, self.organization_id, self._rules(), now, employee_id=employee.id)
        session = self.attendance.active_session(employee.id)
        if session is None:
            return "NOT_CLOCKED_IN", None, ""
        if self.attendance.active_break(session.id) is not None:
            return "ON_BREAK", None, ""
        return "OK", session, acceptance.policy_version

    def _wait(self, employee_id: uuid.UUID, now: datetime) -> int:
        last = self.db.scalar(select(func.max(Screenshot.captured_at)).where(Screenshot.employee_id == employee_id))
        if last is None:
            return 0
        due = last + timedelta(minutes=get_settings().SCREENSHOT_INTERVAL_MINUTES)
        return max(0, int((due - now).total_seconds()))

    def status(self) -> ScreenshotStatus:
        interval = get_settings().SCREENSHOT_INTERVAL_MINUTES
        employee = self.user.employee
        if employee is None:
            return ScreenshotStatus(allowed=False, reason="NO_EMPLOYEE_PROFILE", interval_minutes=interval,
                                    next_in_seconds=0)
        now = clock.utcnow()
        reason, _, _ = self._check(employee, now)
        wait = self._wait(employee.id, now) if reason == "OK" else 0
        return ScreenshotStatus(allowed=reason == "OK", reason=reason, interval_minutes=interval, next_in_seconds=wait)

    def upload(self, jpeg_base64: str) -> None:
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile")
        now = clock.utcnow()
        reason, session, version = self._check(employee, now)
        if reason != "OK" or session is None:
            raise ForbiddenError(_REASONS[reason])
        # One upload per employee at a time, so two simultaneous requests cannot both pass the interval check.
        self.db.execute(select(func.pg_advisory_xact_lock(func.hashtext("screenshot"), func.hashtext(str(employee.id)))))
        wait = self._wait(employee.id, now)
        if wait > EARLY.total_seconds():
            raise TooManyRequestsError("The next screenshot is not due yet", wait)
        try:
            data = base64.b64decode(jpeg_base64, validate=True)
        except (binascii.Error, ValueError):
            raise BusinessRuleError("The screenshot could not be decoded") from None
        if len(data) > MAX_SCREENSHOT_BYTES:
            raise BusinessRuleError("The screenshot is too large")
        if not (data.startswith(b"\xff\xd8\xff") and data.rstrip(b"\x00").endswith(b"\xff\xd9")):
            raise BusinessRuleError("The screenshot must be a JPEG picture")
        shot_id = uuid.uuid4()
        key = f"{self.organization_id}/{employee.id}/{now:%Y-%m-%d}/{shot_id}.bin"
        storage.put(key, data)
        try:
            self.db.add(Screenshot(
                id=shot_id, organization_id=self.organization_id, employee_id=employee.id, work_session_id=session.id,
                captured_at=now, object_key=key, size_bytes=len(data), policy_version=version))
            self.db.commit()
        except Exception:
            self.db.rollback()
            storage.delete(key)  # never leave a picture in the storage that the database does not know about
            raise
        purge_expired(self.db)

    # ---- administrators ------------------------------------------------------------------------
    def _visible(self, stmt):
        cutoff = clock.utcnow() - timedelta(days=get_settings().SCREENSHOT_RETENTION_DAYS)
        return stmt.where(Screenshot.organization_id == self.organization_id, Screenshot.captured_at >= cutoff)

    def list(self, day: date | None, employee_id: uuid.UUID | None, offset: int, limit: int,
             ) -> tuple[list[ScreenshotResponse], int]:
        stmt = self._visible(select(Screenshot, Employee).join(Employee, Employee.id == Screenshot.employee_id))
        if employee_id is not None:
            stmt = stmt.where(Screenshot.employee_id == employee_id)
        if day is not None:
            tz = self._rules().tz
            start = datetime.combine(day, time.min, tzinfo=tz).astimezone(UTC)
            end = datetime.combine(day + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC)
            stmt = stmt.where(Screenshot.captured_at >= start, Screenshot.captured_at < end)
        total = count_rows(self.db, stmt.with_only_columns(Screenshot.id))
        rows = self.db.execute(stmt.order_by(Screenshot.captured_at.desc(), Screenshot.id).offset(offset).limit(limit)).all()
        return [ScreenshotResponse(
            id=s.id, employee_id=e.id, employee_name=f"{e.first_name} {e.last_name or ''}".strip(),
            employee_code=e.employee_code, captured_at=s.captured_at, size_bytes=s.size_bytes) for s, e in rows], total

    def _get(self, screenshot_id: uuid.UUID) -> Screenshot:
        shot = self.db.scalar(self._visible(select(Screenshot).where(Screenshot.id == screenshot_id)))
        if shot is None:
            raise NotFoundError("Screenshot not found")
        return shot

    def _log(self, shot: Screenshot, action: str) -> None:
        self.db.add(ScreenshotAccessEvent(
            organization_id=self.organization_id, screenshot_id=shot.id, employee_id=shot.employee_id,
            actor_user_id=self.user.id, action=action, occurred_at=clock.utcnow()))

    def image(self, screenshot_id: uuid.UUID) -> bytes:
        shot = self._get(screenshot_id)
        data = storage.get(shot.object_key)
        self._log(shot, "VIEWED")
        self.db.commit()  # the log entry is saved before the picture is returned
        return data

    def delete(self, screenshot_id: uuid.UUID) -> None:
        shot = self._get(screenshot_id)
        storage.delete(shot.object_key)
        self._log(shot, "DELETED")
        self.db.delete(shot)
        self.db.commit()
