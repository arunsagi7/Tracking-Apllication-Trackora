"""Attendance business logic.

Trust model: the employee is ALWAYS the authenticated user's own profile, "now" is ALWAYS the
server clock (``app.core.clock.utcnow``), and the organization is ALWAYS the caller's. Nothing
about identity or time is read from the request.

Concurrency: the database enforces "one open session per employee" and "one open break per
session" with partial unique indexes; clock-out / break actions additionally lock the open
session row (SELECT .. FOR UPDATE) so two simultaneous requests are serialized.
"""

import uuid
from collections.abc import Sequence
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.models.attendance import Attendance, BreakSession, OrganizationAttendanceSettings, WorkSession
from app.models.employee import Employee
from app.models.enums import AttendanceStatus, EmploymentStatus, SessionStatus, UserRole
from app.models.user import User
from app.repositories.attendance_repository import AttendanceRepository
from app.schemas.attendance import (
    ActiveBreak,
    ActiveSession,
    AllowedActions,
    AttendanceDetail,
    AttendanceRecord,
    AttendanceSummary,
    BreakResponse,
    MyStatus,
    SessionWithDate,
    SettingsResponse,
    SettingsUpdate,
    WorkSessionResponse,
    WorkState,
)
from app.services import attendance_rules as rules_lib
from app.services.access_policy import manager_department_id
from app.services.attendance_rules import AttendanceRules
from app.core.config import get_settings
from app.services.session_maintenance import close_offline_sessions, close_stale_sessions

PERSISTED_STATUSES = {AttendanceStatus.PRESENT, AttendanceStatus.LATE, AttendanceStatus.HALF_DAY}
PRESENT_STATUSES = (AttendanceStatus.PRESENT, AttendanceStatus.LATE, AttendanceStatus.HALF_DAY)
MAX_RANGE_DAYS = 31
MAX_HISTORY_DAYS = 92


def employee_name(employee: Employee) -> str:
    return f"{employee.first_name} {employee.last_name}".strip() if employee.last_name else employee.first_name


class AttendanceService:
    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.repo = AttendanceRepository(db)

    # ---- helpers --------------------------------------------------------------------
    def rules(self) -> AttendanceRules:
        return rules_lib.rules_from_settings(self.repo.get_settings(self.organization_id))

    def _now(self) -> datetime:
        return clock.utcnow()

    def _close_stale(self, employee: Employee | None = None) -> None:
        """Close sessions left open past local midnight (one employee, or the whole organization)."""
        rules = self.rules()
        now = self._now()
        emp_id = employee.id if employee is not None else None
        close_stale_sessions(self.db, self.organization_id, rules, now, employee_id=emp_id)
        close_offline_sessions(
            self.db, self.organization_id, rules, now,
            timedelta(seconds=get_settings().AUTO_CLOCKOUT_GRACE_SECONDS), employee_id=emp_id,
        )

    def _my_employee(self) -> Employee:
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile, so it cannot record attendance")
        if employee.employment_status == EmploymentStatus.INACTIVE:
            raise ForbiddenError("Inactive employees cannot record attendance")
        return employee

    @staticmethod
    def _net_so_far(session: WorkSession, breaks: Sequence[BreakSession], now: datetime) -> tuple[int, int]:
        """(net work seconds, break seconds) of an OPEN session as of ``now``."""
        break_total = 0
        for item in breaks:
            end = item.break_end_at or now
            break_total += rules_lib.duration_seconds(item.break_start_at, end)
        gross = rules_lib.duration_seconds(session.clock_in_at, now)
        return max(0, gross - break_total), break_total

    def _refresh_totals(self, attendance: Attendance) -> None:
        work, breaks = self.repo.attendance_totals(attendance.id)
        attendance.total_work_seconds = work
        attendance.total_break_seconds = breaks

    def _sync_office_presence(self, status_name: str) -> None:
        """Keep Virtual Office live presence aligned with clock-in, break, and clock-out."""
        from app.models.presence import PresenceStatus
        from app.services.presence_service import PresenceService

        PresenceService(self.db, self.user).sync_work_state(PresenceStatus(status_name))

    # ---- employee actions -----------------------------------------------------------
    def clock_in(self) -> MyStatus:
        employee = self._my_employee()
        self._close_stale(employee)
        now = self._now()
        rules = self.rules()
        if self.repo.active_session(employee.id):
            raise ConflictError("You are already clocked in")
        day = rules_lib.local_date(now, rules)
        attendance = self.repo.get_or_create_attendance(
            self.organization_id, employee.id, day, AttendanceStatus.PRESENT
        )
        self.db.add(
            WorkSession(
                organization_id=self.organization_id, employee_id=employee.id, attendance_id=attendance.id,
                clock_in_at=now, status=SessionStatus.ACTIVE, total_work_seconds=0,
                last_heartbeat_at=now,
            )
        )
        try:
            self.db.flush()  # the partial unique index rejects a concurrent second open session here
        except IntegrityError:
            self.db.rollback()
            raise ConflictError("You are already clocked in") from None
        if attendance.first_clock_in is None:
            attendance.first_clock_in = now
        attendance.status = rules_lib.classify(attendance.first_clock_in, attendance.total_work_seconds, True, rules)
        self._sync_office_presence("ONLINE")
        self.db.commit()
        return self.my_status()

    def _end_screen_share(self, employee, reason: str) -> None:
        """A live screen share never outlives clock-out or a break."""
        from app.services.screen_share_service import ScreenShareService  # local import: avoids an import cycle

        ScreenShareService(self.db, self.user).end_open_for_employee(employee.id, reason)

    def clock_out(self) -> MyStatus:
        employee = self._my_employee()
        self._close_stale(employee)
        now = self._now()
        rules = self.rules()
        session = self.repo.active_session(employee.id, lock=True)
        if session is None:
            raise ConflictError("You are not clocked in")
        if self.repo.active_break(session.id, lock=True):
            raise ConflictError("End your break before clocking out")
        break_seconds = self.repo.completed_break_seconds(session.id)
        gross = rules_lib.duration_seconds(session.clock_in_at, now)
        session.clock_out_at = max(now, session.clock_in_at)
        session.total_work_seconds = max(0, gross - break_seconds)
        session.status = SessionStatus.COMPLETED
        self.db.flush()
        attendance = self.repo.get_attendance(self.organization_id, session.attendance_id)
        assert attendance is not None
        self._refresh_totals(attendance)
        attendance.last_clock_out = session.clock_out_at
        attendance.status = rules_lib.classify(
            attendance.first_clock_in, attendance.total_work_seconds, False, rules
        )
        self._end_screen_share(employee, "CLOCK_OUT")
        self._sync_office_presence("OFFLINE")
        self.db.commit()
        return self.my_status()

    def heartbeat(self) -> MyStatus:
        """The desktop app's "I am still on" ping while clocked in. Refreshes the session's heartbeat so the
        automatic offline clock-out does not fire. If the heartbeats had already stopped long enough, the
        session was closed by ``_close_stale`` above (as of the last heartbeat) and the returned status tells
        the app it may clock the employee in again."""
        employee = self._my_employee()
        self._close_stale(employee)
        session = self.repo.active_session(employee.id, lock=True)
        if session is not None:
            session.last_heartbeat_at = self._now()
            self.db.commit()
        return self.my_status()

    def break_start(self) -> MyStatus:
        employee = self._my_employee()
        self._close_stale(employee)
        now = self._now()
        session = self.repo.active_session(employee.id, lock=True)
        if session is None:
            raise ConflictError("Clock in before starting a break")
        if self.repo.active_break(session.id):
            raise ConflictError("You are already on a break")
        self.db.add(
            BreakSession(
                organization_id=self.organization_id, employee_id=employee.id, work_session_id=session.id,
                break_start_at=max(now, session.clock_in_at), status=SessionStatus.ACTIVE, duration_seconds=0,
            )
        )
        try:
            self.db.flush()
        except IntegrityError:
            self.db.rollback()
            raise ConflictError("You are already on a break") from None
        self._end_screen_share(employee, "BREAK_STARTED")
        self._sync_office_presence("BUSY")
        self.db.commit()
        return self.my_status()

    def break_end(self) -> MyStatus:
        employee = self._my_employee()
        self._close_stale(employee)
        now = self._now()
        session = self.repo.active_session(employee.id, lock=True)
        current = self.repo.active_break(session.id, lock=True) if session else None
        if session is None or current is None:
            raise ConflictError("You are not on a break")
        current.break_end_at = max(now, current.break_start_at)
        current.duration_seconds = rules_lib.duration_seconds(current.break_start_at, current.break_end_at)
        current.status = SessionStatus.COMPLETED
        self.db.flush()
        attendance = self.repo.get_attendance(self.organization_id, session.attendance_id)
        assert attendance is not None
        self._refresh_totals(attendance)
        self._sync_office_presence("ONLINE")
        self.db.commit()
        return self.my_status()

    # ---- employee views -------------------------------------------------------------
    def my_status(self) -> MyStatus:
        employee = self._my_employee()
        self._close_stale(employee)
        now = self._now()
        rules = self.rules()
        session = self.repo.active_session(employee.id)
        attendance: Attendance | None
        active_session = active_break = None
        today_work = today_break = 0
        if session is not None:
            attendance = self.repo.get_attendance(self.organization_id, session.attendance_id)
            breaks = self.repo.session_breaks([session.id]).get(session.id, [])
            work_now, break_now = self._net_so_far(session, breaks, now)
            running = next((b for b in breaks if b.status == SessionStatus.ACTIVE), None)
            active_session = ActiveSession(
                id=session.id, clock_in_at=session.clock_in_at, work_seconds=work_now, break_seconds=break_now
            )
            if running:
                active_break = ActiveBreak(
                    id=running.id, break_start_at=running.break_start_at,
                    seconds=rules_lib.duration_seconds(running.break_start_at, now),
                )
            base_work = attendance.total_work_seconds if attendance else 0
            base_break = attendance.total_break_seconds if attendance else 0
            today_work = base_work + work_now
            today_break = base_break + (active_break.seconds if active_break else 0)
            state = WorkState.ON_BREAK if running else WorkState.WORKING
        else:
            attendance = self.repo.attendance_for_day(
                self.organization_id, employee.id, rules_lib.local_date(now, rules)
            )
            today_work = attendance.total_work_seconds if attendance else 0
            today_break = attendance.total_break_seconds if attendance else 0
            state = WorkState.CLOCKED_OUT if attendance and attendance.first_clock_in else WorkState.NOT_CLOCKED_IN
        # Automatic mode only: if the last session today ended because the desktop went offline (not a manual
        # clock-out), tell the app it may clock the employee back in on its own now that they are back.
        auto_clocked_out = False
        if session is None and rules.auto_clock_in and attendance is not None:
            latest = self.db.scalar(
                select(WorkSession)
                .where(WorkSession.organization_id == self.organization_id,
                       WorkSession.attendance_id == attendance.id)
                .order_by(WorkSession.clock_in_at.desc()).limit(1)
            )
            auto_clocked_out = bool(latest is not None and latest.auto_closed)
        return MyStatus(
            state=state, server_time=now, timezone=rules.timezone_name,
            attendance_date=attendance.attendance_date if attendance else None,
            attendance_status=attendance.status if attendance else None,
            first_clock_in=attendance.first_clock_in if attendance else None,
            last_clock_out=attendance.last_clock_out if attendance else None,
            today_work_seconds=today_work, today_break_seconds=today_break,
            active_session=active_session, active_break=active_break,
            allowed_actions=AllowedActions(
                clock_in=session is None,
                clock_out=state == WorkState.WORKING,
                break_start=state == WorkState.WORKING,
                break_end=state == WorkState.ON_BREAK,
            ),
            auto_clock_in=rules.auto_clock_in,
            auto_clocked_out=auto_clocked_out,
        )

    def _history_range(self, date_from: date | None, date_to: date | None, max_days: int) -> tuple[date, date]:
        today = rules_lib.local_date(self._now(), self.rules())
        end = date_to or today
        start = date_from or end - timedelta(days=29)
        if start > end:
            raise BusinessRuleError("date_from must not be after date_to")
        if (end - start).days + 1 > max_days:
            raise BusinessRuleError(f"Choose a date range of at most {max_days} days")
        return start, end

    def my_attendance(self, date_from: date | None, date_to: date | None, offset: int, limit: int):
        employee = self._my_employee()
        self._close_stale(employee)
        start, end = self._history_range(date_from, date_to, MAX_HISTORY_DAYS)
        rows, total = self.repo.my_attendance_page(self.organization_id, employee.id, start, end, offset, limit)
        records = self._records_from_attendance(
            [(row, employee, None) for row in rows], self.rules(), self._now()
        )
        return records, total

    def my_sessions(self, date_from: date | None, date_to: date | None, offset: int, limit: int):
        employee = self._my_employee()
        self._close_stale(employee)
        start, end = self._history_range(date_from, date_to, MAX_HISTORY_DAYS)
        rows, total = self.repo.my_sessions_page(self.organization_id, employee.id, start, end, offset, limit)
        breaks = self.repo.session_breaks([s.id for s, _ in rows])
        items = [
            SessionWithDate(
                id=s.id, attendance_id=s.attendance_id, clock_in_at=s.clock_in_at, clock_out_at=s.clock_out_at,
                status=s.status, total_work_seconds=s.total_work_seconds, attendance_date=day,
                breaks=[BreakResponse.model_validate(b) for b in breaks.get(s.id, [])],
            )
            for s, day in rows
        ]
        return items, total

    # ---- scope (who may be seen) ----------------------------------------------------
    def _scope_department(self, requested: uuid.UUID | None) -> tuple[uuid.UUID | None, bool]:
        """(department filter, nothing-visible flag). ADMIN sees all; MANAGER only their department."""
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None:
                return None, True
            if requested is not None and requested != own:
                raise ForbiddenError("Managers can only view their own department")
            return own, False
        return requested, False

    def _visible_employee(self, employee_id: uuid.UUID) -> Employee:
        employee = self.repo.get_employee(self.organization_id, employee_id)
        if employee is None:
            raise NotFoundError("Employee not found")
        if self.user.role == UserRole.MANAGER and employee.department_id != manager_department_id(self.user):
            raise NotFoundError("Employee not found")
        return employee

    # ---- record building ------------------------------------------------------------
    def _records_from_attendance(
        self, rows: Sequence[tuple[Attendance, Employee, str | None]], rules: AttendanceRules, now: datetime
    ) -> list[AttendanceRecord]:
        open_sessions = {
            s.attendance_id: s for s in self.repo.open_sessions_by_attendance([a.id for a, _, _ in rows])
        }
        breaks = self.repo.session_breaks([s.id for s in open_sessions.values()])
        records = []
        for attendance, employee, department_name in rows:
            live_seconds, live_state = 0, None
            open_session = open_sessions.get(attendance.id)
            if open_session is not None:
                session_breaks = breaks.get(open_session.id, [])
                live_seconds, _ = self._net_so_far(open_session, session_breaks, now)
                on_break = any(b.status == SessionStatus.ACTIVE for b in session_breaks)
                live_state = WorkState.ON_BREAK if on_break else WorkState.WORKING
            records.append(
                AttendanceRecord(
                    id=attendance.id, is_recorded=True, employee_id=employee.id,
                    employee_code=employee.employee_code, employee_name=employee_name(employee),
                    department_id=employee.department_id, department_name=department_name,
                    attendance_date=attendance.attendance_date, status=attendance.status,
                    first_clock_in=attendance.first_clock_in, last_clock_out=attendance.last_clock_out,
                    total_work_seconds=attendance.total_work_seconds,
                    total_break_seconds=attendance.total_break_seconds,
                    live_work_seconds=live_seconds, live_state=live_state, notes=attendance.notes,
                )
            )
        return records

    def _derived_records(
        self, start: date, end: date, department_id: uuid.UUID | None, search: str | None,
        employee_id: uuid.UUID | None, status: AttendanceStatus | None, rules: AttendanceRules, now: datetime,
    ) -> list[AttendanceRecord]:
        """ABSENT / ON_LEAVE days that have no stored row. Never stored, only derived."""
        if status not in (None, AttendanceStatus.ABSENT, AttendanceStatus.ON_LEAVE):
            return []
        employees = self.repo.trackable_employees(self.organization_id, department_id, search, employee_id)
        recorded = self.repo.recorded_keys(self.organization_id, start, end)
        leave_ranges = self.repo.approved_leave_ranges(self.organization_id, start, end, department_id, employee_id)
        today = rules_lib.local_date(now, rules)
        out: list[AttendanceRecord] = []
        day = start
        while day <= end:
            if rules_lib.is_working_day(day, rules) and day <= today:
                for employee, department_name in employees:
                    if (employee.id, day) in recorded:
                        continue
                    if employee.date_of_joining and employee.date_of_joining > day:
                        continue
                    on_approved_leave = any(s <= day <= e for s, e in leave_ranges.get(employee.id, ()))
                    if employee.employment_status == EmploymentStatus.ON_LEAVE or on_approved_leave:
                        derived = AttendanceStatus.ON_LEAVE
                    elif rules_lib.absence_is_countable(day, now, rules):
                        derived = AttendanceStatus.ABSENT
                    else:
                        continue
                    if status is not None and derived != status:
                        continue
                    out.append(
                        AttendanceRecord(
                            id=None, is_recorded=False, employee_id=employee.id,
                            employee_code=employee.employee_code, employee_name=employee_name(employee),
                            department_id=employee.department_id, department_name=department_name,
                            attendance_date=day, status=derived, first_clock_in=None, last_clock_out=None,
                            total_work_seconds=0, total_break_seconds=0,
                        )
                    )
            day += timedelta(days=1)
        return out

    def list_records(
        self, *, date_from: date | None, date_to: date | None, status: AttendanceStatus | None,
        department_id: uuid.UUID | None, search: str | None, offset: int, limit: int,
        employee_id: uuid.UUID | None = None, max_days: int = MAX_RANGE_DAYS,
    ) -> tuple[list[AttendanceRecord], int]:
        self._close_stale()
        rules = self.rules()
        now = self._now()
        today = rules_lib.local_date(now, rules)
        end = date_to or date_from or today
        start = date_from or end
        if start > end:
            raise BusinessRuleError("date_from must not be after date_to")
        if (end - start).days + 1 > max_days:
            raise BusinessRuleError(f"Choose a date range of at most {max_days} days")
        department_id, nothing = self._scope_department(department_id)
        if nothing:
            return [], 0
        args = (self.organization_id, start, end, department_id, search, employee_id, status)
        if status in PERSISTED_STATUSES:
            total = self.repo.count_records(*args)
            rows = self.repo.page_records(*args, offset=offset, limit=limit)
            return self._records_from_attendance(rows, rules, now), total
        rows = self.repo.all_records(*args)
        records = self._records_from_attendance(rows, rules, now)
        records += self._derived_records(start, end, department_id, search, employee_id, status, rules, now)
        records.sort(key=lambda r: (-r.attendance_date.toordinal(), r.employee_name.lower(), str(r.employee_id)))
        return records[offset: offset + limit], len(records)

    def employee_history(
        self, employee_id: uuid.UUID, date_from: date | None, date_to: date | None, offset: int, limit: int
    ) -> tuple[list[AttendanceRecord], int]:
        self._visible_employee(employee_id)  # 404 for other organizations / other departments
        start, end = self._history_range(date_from, date_to, MAX_HISTORY_DAYS)
        return self.list_records(
            date_from=start, date_to=end, status=None, department_id=None, search=None,
            offset=offset, limit=limit, employee_id=employee_id, max_days=MAX_HISTORY_DAYS,
        )

    def detail(self, attendance_id: uuid.UUID) -> AttendanceDetail:
        self._close_stale()
        attendance = self.repo.get_attendance(self.organization_id, attendance_id)
        if attendance is None:
            raise NotFoundError("Attendance record not found")
        employee = self._visible_employee(attendance.employee_id)
        department_name = employee.department.name if employee.department else None
        rules = self.rules()
        now = self._now()
        record = self._records_from_attendance([(attendance, employee, department_name)], rules, now)[0]
        sessions = [WorkSessionResponse.model_validate(s) for s in attendance.sessions]
        return AttendanceDetail(**record.model_dump(), sessions=sessions)

    # ---- summary --------------------------------------------------------------------
    def summary(self, day: date | None, department_id: uuid.UUID | None) -> AttendanceSummary:
        self._close_stale()
        rules = self.rules()
        now = self._now()
        today = rules_lib.local_date(now, rules)
        day = day or today
        department_id, nothing = self._scope_department(department_id)
        working_day = rules_lib.is_working_day(day, rules)
        countable = rules_lib.absence_is_countable(day, now, rules)
        empty = AttendanceSummary(
            date=day, timezone=rules.timezone_name, is_working_day=working_day, absence_counted=countable,
            cutoff_time=rules.end, total_employees=0, present=0, late=0, half_day=0, absent=0, on_leave=0,
            working_now=0, on_break=0, total_work_seconds=0, server_time=now,
        )
        if nothing:
            return empty
        counts, stored_seconds = self.repo.status_counts(self.organization_id, day, department_id)
        working = on_break = live_seconds = 0
        open_rows = self.repo.open_sessions_in_scope(self.organization_id, department_id)
        breaks = self.repo.session_breaks([s.id for s, _ in open_rows])
        for session, attendance_date in open_rows:
            session_breaks = breaks.get(session.id, [])
            net, _ = self._net_so_far(session, session_breaks, now)
            if any(b.status == SessionStatus.ACTIVE for b in session_breaks):
                on_break += 1
            else:
                working += 1
            if attendance_date == day:
                live_seconds += net
        absent = 0
        if countable:
            absent = self.repo.count_without_record(
                self.organization_id, day, department_id, EmploymentStatus.ACTIVE
            )
        on_leave = counts.get(AttendanceStatus.ON_LEAVE, 0)
        if working_day and day <= today:
            on_leave += self.repo.count_without_record(
                self.organization_id, day, department_id, EmploymentStatus.ON_LEAVE
            )
        return empty.model_copy(
            update={
                "total_employees": self.repo.count_trackable(self.organization_id, department_id),
                "present": sum(counts.get(s, 0) for s in PRESENT_STATUSES),
                "late": counts.get(AttendanceStatus.LATE, 0),
                "half_day": counts.get(AttendanceStatus.HALF_DAY, 0),
                "absent": absent, "on_leave": on_leave, "working_now": working, "on_break": on_break,
                "total_work_seconds": stored_seconds + live_seconds,
            }
        )

    # ---- settings -------------------------------------------------------------------
    @staticmethod
    def _settings_response(row: OrganizationAttendanceSettings | None) -> SettingsResponse:
        rules = rules_lib.rules_from_settings(row)
        return SettingsResponse(
            timezone=rules.timezone_name, working_days=sorted(rules.working_days), expected_start_time=rules.start,
            expected_end_time=rules.end, grace_period_minutes=rules.grace_minutes,
            half_day_min_hours=row.half_day_min_hours if row else 4, is_default=row is None,
            auto_clock_in_enabled=bool(row.auto_clock_in_enabled) if row else False,
        )

    def get_settings(self) -> SettingsResponse:
        return self._settings_response(self.repo.get_settings(self.organization_id))

    def update_settings(self, data: SettingsUpdate) -> SettingsResponse:
        changes = data.model_dump(exclude_unset=True)
        if "timezone" in changes:
            try:
                rules_lib.load_zone(changes["timezone"])
            except ValueError as exc:
                raise BusinessRuleError(str(exc)) from None
        row = self.repo.get_settings(self.organization_id)
        defaults = rules_lib.default_rules()
        start = changes.get("expected_start_time", row.expected_start_time if row else defaults.start)
        end = changes.get("expected_end_time", row.expected_end_time if row else defaults.end)
        if start >= end:
            raise BusinessRuleError("Expected end time must be after the expected start time")
        if row is None:
            row = OrganizationAttendanceSettings(organization_id=self.organization_id)
            self.db.add(row)
        for field, value in changes.items():
            setattr(row, field, value)
        row.updated_by_user_id = self.user.id
        self.db.commit()
        self.db.refresh(row)
        return self._settings_response(row)
