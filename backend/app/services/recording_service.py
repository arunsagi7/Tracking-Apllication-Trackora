"""Work-session screen recordings.

Checked by the server for every segment, never trusted from the desktop app: recording is on for the organization, the
employee accepted a policy version that discloses it, and the segment lies inside one of their own work sessions and
outside every break. Only administrators can play a recording, and every opening is logged.

Flow: the app records a segment, asks for a ticket, encrypts the video with the ticket's key, uploads it straight to
the storage and confirms. A segment becomes visible only after the server has seen the stored file.
"""

import base64
import binascii
import logging
import uuid
from datetime import UTC, date, datetime, time, timedelta

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.core import clock, monitoring_policy
from app.core.config import get_settings
from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.integrations import storage
from app.models.attendance import BreakSession, WorkSession
from app.models.employee import Employee
from app.models.recording import PENDING, READY, Recording, RecordingAccessEvent
from app.models.user import User
from app.repositories.attendance_repository import AttendanceRepository
from app.repositories.pagination import count_rows
from app.schemas.recording import (
    MAX_RECORDING_BYTES, RecordedSession, RecordingResponse, RecordingSettings, RecordingStatus, RecordingTicket,
    RecordingTicketRequest,
)
from app.services import attendance_rules as rules_lib
from app.services import live_monitoring
from app.services.session_maintenance import close_stale_sessions

log = logging.getLogger("trackora.recordings")
TOLERANCE = timedelta(seconds=5)          # between the moment a break or clock-out is saved and the app stopping
UPLOAD_WINDOW = timedelta(days=7)         # a computer that was offline may still send what it has
UNCONFIRMED_AFTER = timedelta(days=2)     # an upload that was never confirmed is removed
UPLOAD_URL_SECONDS = 900
GB = 1024 ** 3


def _expired(now: datetime):
    return or_(Recording.ended_at < now - timedelta(days=get_settings().RECORDING_RETENTION_DAYS),
               and_(Recording.status == PENDING, Recording.created_at < now - UNCONFIRMED_AFTER))


def purge_expired(db: Session, limit: int = 10) -> int:
    """Delete recordings past the retention period and uploads that were never confirmed: the file first, then its row.

    If the storage is unreachable the row stays, so the file is tried again instead of being forgotten there.
    """
    rows = db.scalars(select(Recording).where(_expired(clock.utcnow()))
                      .order_by(Recording.ended_at).limit(limit).with_for_update(skip_locked=True)).all()
    removed = 0
    for row in rows:
        try:
            storage.delete(row.object_key)
        except storage.StorageError:
            log.warning("Expired recordings could not be deleted; they will be tried again")
            break
        db.delete(row)
        removed += 1
    db.commit()
    return removed


class RecordingService:
    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.attendance = AttendanceRepository(db)

    def _rules(self) -> rules_lib.AttendanceRules:
        return rules_lib.rules_from_settings(self.attendance.get_settings(self.organization_id))

    def _stored_bytes(self, *where) -> int:
        return int(self.db.scalar(select(func.coalesce(func.sum(Recording.size_bytes), 0)).where(*where)) or 0)

    def _storage_full(self) -> bool:
        limit = get_settings().RECORDING_MAX_STORAGE_GB
        return limit > 0 and self._stored_bytes() >= limit * GB

    def settings(self, for_admin: bool) -> RecordingSettings:
        s = get_settings()
        return RecordingSettings(
            enabled=live_monitoring.recordings_on(self.db, self.organization_id),
            retention_days=s.RECORDING_RETENTION_DAYS, max_storage_gb=s.RECORDING_MAX_STORAGE_GB if for_admin else 0,
            stored_bytes=self._stored_bytes(Recording.organization_id == self.organization_id) if for_admin else None)

    # ---- employee (desktop app) ----------------------------------------------------------------
    def _accepted_version(self, employee: Employee) -> str | None:
        acceptance = live_monitoring.valid_acceptance(self.db, self.organization_id, employee.id)
        if acceptance is None or not monitoring_policy.covers_recording(acceptance.policy_version):
            return None
        return acceptance.policy_version

    def status(self) -> RecordingStatus:
        s = get_settings()
        now = clock.utcnow()

        def answer(reason: str, session: WorkSession | None = None) -> RecordingStatus:
            return RecordingStatus(
                allowed=reason == "OK", reason=reason, work_session_id=session.id if session else None,
                segment_seconds=s.RECORDING_SEGMENT_SECONDS, fps=s.RECORDING_FPS, bitrate_kbps=s.RECORDING_BITRATE_KBPS,
                max_width=s.RECORDING_MAX_WIDTH, server_time=now)

        employee = self.user.employee
        if employee is None:
            return answer("NO_EMPLOYEE_PROFILE")
        if not live_monitoring.recordings_on(self.db, self.organization_id):
            return answer("RECORDING_OFF")
        if self._accepted_version(employee) is None:
            return answer("POLICY_NOT_ACCEPTED")
        close_stale_sessions(self.db, self.organization_id, self._rules(), now, employee_id=employee.id)
        session = self.attendance.active_session(employee.id)
        if session is None:
            return answer("NOT_CLOCKED_IN")
        if self.attendance.active_break(session.id) is not None:
            return answer("ON_BREAK", session)
        if self._storage_full():
            return answer("STORAGE_FULL", session)
        return answer("OK", session)

    def _check_segment(self, employee: Employee, data: RecordingTicketRequest, now: datetime) -> None:
        s = get_settings()
        seconds = (data.ended_at - data.started_at).total_seconds()
        if seconds < 1:
            raise BusinessRuleError("The recording has no length")
        if seconds > s.RECORDING_SEGMENT_SECONDS + 60:
            raise BusinessRuleError("The recording is longer than one segment")
        if data.size_bytes > min(MAX_RECORDING_BYTES, int(s.RECORDING_BITRATE_KBPS * 125 * seconds * 3) + 5 * 1024 * 1024):
            raise BusinessRuleError("The recording is too large")
        if data.ended_at < now - min(UPLOAD_WINDOW, timedelta(days=s.RECORDING_RETENTION_DAYS)):
            raise BusinessRuleError("The recording is too old to be uploaded")
        # Organization AND employee are part of the lookup: another person's session is simply "not found".
        session = self.db.scalar(select(WorkSession).where(
            WorkSession.id == data.work_session_id, WorkSession.organization_id == self.organization_id,
            WorkSession.employee_id == employee.id))
        if session is None:
            raise NotFoundError("Work session not found")
        if data.started_at < session.clock_in_at - TOLERANCE or data.ended_at > (session.clock_out_at or now) + TOLERANCE:
            raise BusinessRuleError("The recording is outside the work session")
        on_break = self.db.scalar(select(BreakSession.id).where(
            BreakSession.work_session_id == session.id,
            BreakSession.break_start_at < data.ended_at - TOLERANCE,
            or_(BreakSession.break_end_at.is_(None), BreakSession.break_end_at > data.started_at + TOLERANCE)).limit(1))
        if on_break is not None:
            raise BusinessRuleError("The recording overlaps a break")

    def ticket(self, data: RecordingTicketRequest) -> RecordingTicket:
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile")
        if not live_monitoring.recordings_on(self.db, self.organization_id):
            raise ForbiddenError("Screen recording is not switched on for this organization")
        version = self._accepted_version(employee)
        if version is None:
            raise ForbiddenError("The employee has not accepted a monitoring policy that covers screen recording")
        now = clock.utcnow()
        # One ticket per employee at a time, so two simultaneous requests cannot both pass the overlap check.
        self.db.execute(select(func.pg_advisory_xact_lock(func.hashtext("recording"), func.hashtext(str(employee.id)))))
        row = self.db.scalar(select(Recording).where(
            Recording.employee_id == employee.id, Recording.client_id == data.client_id))
        if row is None:
            self._check_segment(employee, data, now)
            overlap = self.db.scalar(select(Recording.id).where(
                Recording.employee_id == employee.id, Recording.started_at < data.ended_at - TOLERANCE,
                Recording.ended_at > data.started_at + TOLERANCE).limit(1))
            if overlap is not None:
                raise ConflictError("This time is already recorded")
            if self._storage_full():
                raise ConflictError("The recording storage is full")
            recording_id = uuid.uuid4()
            row = Recording(
                id=recording_id, client_id=data.client_id, organization_id=self.organization_id, employee_id=employee.id,
                work_session_id=data.work_session_id, started_at=data.started_at.astimezone(UTC),
                ended_at=data.ended_at.astimezone(UTC),
                duration_seconds=int((data.ended_at - data.started_at).total_seconds()), status=PENDING,
                object_key=f"recordings/{self.organization_id}/{employee.id}/{data.started_at.astimezone(UTC):%Y-%m-%d}/{recording_id}.bin",
                size_bytes=data.size_bytes, policy_version=version)
            self.db.add(row)
        elif row.status == PENDING and row.size_bytes != data.size_bytes:
            raise ConflictError("This recording was announced with a different size")
        ready = row.status == READY
        answer = RecordingTicket(
            id=row.id, object_key=row.object_key,
            key_base64="" if ready else base64.b64encode(storage.object_secret(row.object_key)).decode(),
            upload_url=None if ready else storage.presigned_put(row.object_key, UPLOAD_URL_SECONDS), already_uploaded=ready)
        self.db.commit()
        return answer

    def _mine(self, recording_id: uuid.UUID) -> Recording:
        employee = self.user.employee
        row = self.db.scalar(select(Recording).where(
            Recording.id == recording_id, Recording.organization_id == self.organization_id,
            Recording.employee_id == employee.id).with_for_update()) if employee else None
        if row is None:
            raise NotFoundError("Recording not found")
        return row

    def receive_content(self, recording_id: uuid.UUID, content_base64: str) -> None:
        """Development servers without cloud storage only."""
        row = self._mine(recording_id)
        if row.status == READY:
            return
        try:
            blob = base64.b64decode(content_base64, validate=True)
        except (binascii.Error, ValueError):
            raise BusinessRuleError("The recording could not be decoded") from None
        if len(blob) != row.size_bytes:
            raise BusinessRuleError("The recording does not have the announced size")
        storage.put_encrypted(row.object_key, blob)

    def complete(self, recording_id: uuid.UUID) -> None:
        row = self._mine(recording_id)
        if row.status == READY:
            return
        stored = storage.size(row.object_key)
        if stored is None:
            raise ConflictError("The recording has not arrived in the storage yet")
        if stored != row.size_bytes:
            storage.delete(row.object_key)
            self.db.delete(row)
            self.db.commit()
            raise BusinessRuleError("The stored recording does not have the announced size")
        row.status = READY
        self.db.commit()
        purge_expired(self.db)

    # ---- administrators ------------------------------------------------------------------------
    def _visible(self, stmt):
        cutoff = clock.utcnow() - timedelta(days=get_settings().RECORDING_RETENTION_DAYS)
        return stmt.where(Recording.organization_id == self.organization_id, Recording.status == READY,
                          Recording.ended_at >= cutoff)

    def sessions(self, day: date | None, employee_id: uuid.UUID | None, offset: int, limit: int,
                 ) -> tuple[list[RecordedSession], int]:
        first = func.min(Recording.started_at)
        stmt = self._visible(
            select(Recording.work_session_id, Employee.id, Employee.first_name, Employee.last_name, Employee.employee_code,
                   first, func.max(Recording.ended_at), func.sum(Recording.duration_seconds), func.count(),
                   func.sum(Recording.size_bytes)).join(Employee, Employee.id == Recording.employee_id))
        if employee_id is not None:
            stmt = stmt.where(Recording.employee_id == employee_id)
        if day is not None:
            tz = self._rules().tz
            start = datetime.combine(day, time.min, tzinfo=tz).astimezone(UTC)
            end = datetime.combine(day + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC)
            stmt = stmt.where(Recording.started_at >= start, Recording.started_at < end)
        stmt = stmt.group_by(Recording.work_session_id, Employee.id)
        total = count_rows(self.db, stmt.with_only_columns(Recording.work_session_id))
        rows = self.db.execute(stmt.order_by(first.desc(), Recording.work_session_id).offset(offset).limit(limit)).all()
        return [RecordedSession(
            work_session_id=r[0], employee_id=r[1], employee_name=f"{r[2]} {r[3] or ''}".strip(), employee_code=r[4],
            first_started_at=r[5], last_ended_at=r[6], recorded_seconds=int(r[7]), segments=r[8], size_bytes=int(r[9]),
        ) for r in rows], total

    def segments(self, work_session_id: uuid.UUID) -> list[RecordingResponse]:
        rows = self.db.scalars(self._visible(select(Recording).where(Recording.work_session_id == work_session_id))
                               .order_by(Recording.started_at)).all()
        return [RecordingResponse.model_validate(r) for r in rows]

    def _get(self, recording_id: uuid.UUID) -> Recording:
        row = self.db.scalar(self._visible(select(Recording).where(Recording.id == recording_id)))
        if row is None:
            raise NotFoundError("Recording not found")
        return row

    def _log(self, row: Recording, action: str) -> None:
        self.db.add(RecordingAccessEvent(
            organization_id=self.organization_id, recording_id=row.id, employee_id=row.employee_id,
            actor_user_id=self.user.id, action=action, occurred_at=clock.utcnow()))

    def video(self, recording_id: uuid.UUID) -> bytes:
        row = self._get(recording_id)
        data = storage.get_recording(row.object_key)
        self._log(row, "VIEWED")
        self.db.commit()  # the log entry is saved before the video is returned
        return data

    def delete(self, recording_id: uuid.UUID) -> None:
        row = self._get(recording_id)
        storage.delete(row.object_key)
        self._log(row, "DELETED")
        self.db.delete(row)
        self.db.commit()
