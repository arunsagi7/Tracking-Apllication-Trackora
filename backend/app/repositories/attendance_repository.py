import uuid
from collections.abc import Sequence
from datetime import date

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session, selectinload

from app.models.attendance import Attendance, BreakSession, OrganizationAttendanceSettings, WorkSession
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import AttendanceStatus, EmploymentStatus, SessionStatus


def like_pattern(term: str) -> str:
    escaped = term.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


class AttendanceRepository:
    """Every query takes the organization id and filters by it."""

    def __init__(self, db: Session) -> None:
        self.db = db

    # ---- settings -------------------------------------------------------------------
    def get_settings(self, organization_id: uuid.UUID) -> OrganizationAttendanceSettings | None:
        return self.db.scalar(
            select(OrganizationAttendanceSettings).where(
                OrganizationAttendanceSettings.organization_id == organization_id
            )
        )

    # ---- employees ------------------------------------------------------------------
    def get_employee(self, organization_id: uuid.UUID, employee_id: uuid.UUID) -> Employee | None:
        return self.db.scalar(
            select(Employee).where(Employee.organization_id == organization_id, Employee.id == employee_id)
        )

    def _employee_filters(
        self, organization_id: uuid.UUID, department_id: uuid.UUID | None, search: str | None
    ) -> list:
        conditions = [Employee.organization_id == organization_id]
        if department_id is not None:
            conditions.append(Employee.department_id == department_id)
        if search and search.strip():
            pattern = like_pattern(search)
            full_name = func.concat(Employee.first_name, " ", func.coalesce(Employee.last_name, ""))
            conditions.append(
                or_(Employee.employee_code.ilike(pattern, escape="\\"), full_name.ilike(pattern, escape="\\"))
            )
        return conditions

    def trackable_employees(
        self, organization_id: uuid.UUID, department_id: uuid.UUID | None, search: str | None,
        employee_id: uuid.UUID | None = None,
    ) -> Sequence[tuple[Employee, str | None]]:
        """ACTIVE and ON_LEAVE employees (INACTIVE people are not expected at work)."""
        stmt = (
            select(Employee, Department.name)
            .outerjoin(
                Department,
                and_(Department.id == Employee.department_id, Department.organization_id == Employee.organization_id),
            )
            .where(
                *self._employee_filters(organization_id, department_id, search),
                Employee.employment_status.in_([EmploymentStatus.ACTIVE, EmploymentStatus.ON_LEAVE]),
            )
        )
        if employee_id is not None:
            stmt = stmt.where(Employee.id == employee_id)
        return self.db.execute(stmt).all()

    # ---- sessions -------------------------------------------------------------------
    def active_session(self, employee_id: uuid.UUID, lock: bool = False) -> WorkSession | None:
        stmt = select(WorkSession).where(
            WorkSession.employee_id == employee_id, WorkSession.status == SessionStatus.ACTIVE
        )
        if lock:
            stmt = stmt.with_for_update()
        return self.db.scalar(stmt)

    def active_break(self, work_session_id: uuid.UUID, lock: bool = False) -> BreakSession | None:
        stmt = select(BreakSession).where(
            BreakSession.work_session_id == work_session_id, BreakSession.status == SessionStatus.ACTIVE
        )
        if lock:
            stmt = stmt.with_for_update()
        return self.db.scalar(stmt)

    def completed_break_seconds(self, work_session_id: uuid.UUID) -> int:
        return (
            self.db.scalar(
                select(func.coalesce(func.sum(BreakSession.duration_seconds), 0)).where(
                    BreakSession.work_session_id == work_session_id,
                    BreakSession.status == SessionStatus.COMPLETED,
                )
            )
            or 0
        )

    def session_breaks(self, session_ids: Sequence[uuid.UUID]) -> dict[uuid.UUID, list[BreakSession]]:
        if not session_ids:
            return {}
        rows = self.db.scalars(
            select(BreakSession)
            .where(BreakSession.work_session_id.in_(session_ids))
            .order_by(BreakSession.break_start_at)
        ).all()
        grouped: dict[uuid.UUID, list[BreakSession]] = {}
        for item in rows:
            grouped.setdefault(item.work_session_id, []).append(item)
        return grouped

    def open_sessions_by_attendance(self, attendance_ids: Sequence[uuid.UUID]) -> Sequence[WorkSession]:
        if not attendance_ids:
            return []
        return self.db.scalars(
            select(WorkSession).where(
                WorkSession.attendance_id.in_(attendance_ids), WorkSession.status == SessionStatus.ACTIVE
            )
        ).all()

    def open_sessions_in_scope(
        self, organization_id: uuid.UUID, department_id: uuid.UUID | None
    ) -> Sequence[tuple[WorkSession, date]]:
        stmt = (
            select(WorkSession, Attendance.attendance_date)
            .join(
                Attendance,
                and_(Attendance.id == WorkSession.attendance_id, Attendance.organization_id == WorkSession.organization_id),
            )
            .join(
                Employee,
                and_(Employee.id == WorkSession.employee_id, Employee.organization_id == WorkSession.organization_id),
            )
            .where(WorkSession.organization_id == organization_id, WorkSession.status == SessionStatus.ACTIVE)
        )
        if department_id is not None:
            stmt = stmt.where(Employee.department_id == department_id)
        return self.db.execute(stmt).all()

    # ---- attendance rows ------------------------------------------------------------
    def get_or_create_attendance(
        self, organization_id: uuid.UUID, employee_id: uuid.UUID, day: date, status: AttendanceStatus
    ) -> Attendance:
        """INSERT .. ON CONFLICT DO NOTHING, then read: two simultaneous first clock-ins of a day
        end up sharing one row instead of one of them failing."""
        self.db.execute(
            pg_insert(Attendance)
            .values(
                id=uuid.uuid4(), organization_id=organization_id, employee_id=employee_id,
                attendance_date=day, status=status,
            )
            .on_conflict_do_nothing(constraint="uq_attendance_org_employee_date")
        )
        return self.db.scalars(
            select(Attendance)
            .where(
                Attendance.organization_id == organization_id,
                Attendance.employee_id == employee_id,
                Attendance.attendance_date == day,
            )
            .execution_options(populate_existing=True)
        ).one()

    def get_attendance(self, organization_id: uuid.UUID, attendance_id: uuid.UUID) -> Attendance | None:
        return self.db.scalar(
            select(Attendance)
            .where(Attendance.organization_id == organization_id, Attendance.id == attendance_id)
            .options(selectinload(Attendance.sessions).selectinload(WorkSession.breaks))
        )

    def attendance_for_day(
        self, organization_id: uuid.UUID, employee_id: uuid.UUID, day: date
    ) -> Attendance | None:
        return self.db.scalar(
            select(Attendance).where(
                Attendance.organization_id == organization_id,
                Attendance.employee_id == employee_id,
                Attendance.attendance_date == day,
            )
        )

    def attendance_totals(self, attendance_id: uuid.UUID) -> tuple[int, int]:
        """(net work seconds of COMPLETED sessions, seconds of COMPLETED breaks) of one day."""
        work = self.db.scalar(
            select(func.coalesce(func.sum(WorkSession.total_work_seconds), 0)).where(
                WorkSession.attendance_id == attendance_id, WorkSession.status == SessionStatus.COMPLETED
            )
        )
        breaks = self.db.scalar(
            select(func.coalesce(func.sum(BreakSession.duration_seconds), 0))
            .join(WorkSession, WorkSession.id == BreakSession.work_session_id)
            .where(WorkSession.attendance_id == attendance_id, BreakSession.status == SessionStatus.COMPLETED)
        )
        return int(work or 0), int(breaks or 0)

    # ---- listing --------------------------------------------------------------------
    def _record_stmt(
        self, organization_id: uuid.UUID, date_from: date, date_to: date, department_id: uuid.UUID | None,
        search: str | None, employee_id: uuid.UUID | None, status: AttendanceStatus | None,
    ):
        stmt = (
            select(Attendance, Employee, Department.name)
            .join(
                Employee,
                and_(Employee.id == Attendance.employee_id, Employee.organization_id == Attendance.organization_id),
            )
            .outerjoin(
                Department,
                and_(Department.id == Employee.department_id, Department.organization_id == Employee.organization_id),
            )
            .where(
                Attendance.organization_id == organization_id,
                Attendance.attendance_date >= date_from,
                Attendance.attendance_date <= date_to,
                *self._employee_filters(organization_id, department_id, search),
            )
        )
        if employee_id is not None:
            stmt = stmt.where(Attendance.employee_id == employee_id)
        if status is not None:
            stmt = stmt.where(Attendance.status == status)
        return stmt

    def count_records(self, *args, **kwargs) -> int:
        stmt = self._record_stmt(*args, **kwargs)
        return self.db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0

    def page_records(self, *args, offset: int, limit: int, **kwargs):
        stmt = (
            self._record_stmt(*args, **kwargs)
            .order_by(Attendance.attendance_date.desc(), Employee.first_name, Employee.last_name, Employee.id)
            .offset(offset)
            .limit(limit)
        )
        return self.db.execute(stmt).all()

    def all_records(self, *args, **kwargs):
        stmt = self._record_stmt(*args, **kwargs).order_by(Attendance.attendance_date.desc())
        return self.db.execute(stmt).all()

    def approved_leave_ranges(
        self, organization_id: uuid.UUID, start: date, end: date,
        department_id: uuid.UUID | None = None, employee_id: uuid.UUID | None = None,
    ) -> dict[uuid.UUID, list[tuple[date, date]]]:
        """Approved LEAVE requests (whole-day leave, not hourly permission) overlapping [start, end],
        as employee_id -> list of (from, to). Used to show those days as ON_LEAVE in attendance."""
        from app.models.leave_request import LeaveRequest, LeaveStatus, LeaveType

        stmt = (
            select(LeaveRequest.employee_id, LeaveRequest.start_date, LeaveRequest.end_date)
            .join(Employee, Employee.id == LeaveRequest.employee_id)
            .where(
                LeaveRequest.organization_id == organization_id,
                LeaveRequest.status == LeaveStatus.APPROVED,
                LeaveRequest.request_type == LeaveType.LEAVE,
                LeaveRequest.start_date.is_not(None), LeaveRequest.end_date.is_not(None),
                LeaveRequest.start_date <= end, LeaveRequest.end_date >= start,
            )
        )
        if department_id is not None:
            stmt = stmt.where(Employee.department_id == department_id)
        if employee_id is not None:
            stmt = stmt.where(LeaveRequest.employee_id == employee_id)
        ranges: dict[uuid.UUID, list[tuple[date, date]]] = {}
        for emp_id, s, e in self.db.execute(stmt):
            ranges.setdefault(emp_id, []).append((s, e))
        return ranges

    def recorded_keys(
        self, organization_id: uuid.UUID, date_from: date, date_to: date
    ) -> set[tuple[uuid.UUID, date]]:
        rows = self.db.execute(
            select(Attendance.employee_id, Attendance.attendance_date).where(
                Attendance.organization_id == organization_id,
                Attendance.attendance_date >= date_from,
                Attendance.attendance_date <= date_to,
            )
        ).all()
        return {(employee_id, day) for employee_id, day in rows}

    # ---- own history ----------------------------------------------------------------
    def my_attendance_page(
        self, organization_id: uuid.UUID, employee_id: uuid.UUID, date_from: date, date_to: date,
        offset: int, limit: int,
    ) -> tuple[Sequence[Attendance], int]:
        base = select(Attendance).where(
            Attendance.organization_id == organization_id,
            Attendance.employee_id == employee_id,
            Attendance.attendance_date >= date_from,
            Attendance.attendance_date <= date_to,
        )
        total = self.db.scalar(select(func.count()).select_from(base.order_by(None).subquery())) or 0
        rows = self.db.scalars(base.order_by(Attendance.attendance_date.desc()).offset(offset).limit(limit)).all()
        return rows, total

    def my_sessions_page(
        self, organization_id: uuid.UUID, employee_id: uuid.UUID, date_from: date, date_to: date,
        offset: int, limit: int,
    ) -> tuple[Sequence[tuple[WorkSession, date]], int]:
        base = (
            select(WorkSession, Attendance.attendance_date)
            .join(
                Attendance,
                and_(Attendance.id == WorkSession.attendance_id, Attendance.organization_id == WorkSession.organization_id),
            )
            .where(
                WorkSession.organization_id == organization_id,
                WorkSession.employee_id == employee_id,
                Attendance.attendance_date >= date_from,
                Attendance.attendance_date <= date_to,
            )
        )
        total = self.db.scalar(select(func.count()).select_from(base.order_by(None).subquery())) or 0
        rows = self.db.execute(base.order_by(WorkSession.clock_in_at.desc()).offset(offset).limit(limit)).all()
        return rows, total

    # ---- summary --------------------------------------------------------------------
    def status_counts(
        self, organization_id: uuid.UUID, day: date, department_id: uuid.UUID | None
    ) -> tuple[dict[AttendanceStatus, int], int]:
        stmt = (
            select(Attendance.status, func.count(), func.coalesce(func.sum(Attendance.total_work_seconds), 0))
            .join(
                Employee,
                and_(Employee.id == Attendance.employee_id, Employee.organization_id == Attendance.organization_id),
            )
            .where(Attendance.organization_id == organization_id, Attendance.attendance_date == day)
            .group_by(Attendance.status)
        )
        if department_id is not None:
            stmt = stmt.where(Employee.department_id == department_id)
        counts: dict[AttendanceStatus, int] = {}
        seconds = 0
        for status, count, work in self.db.execute(stmt).all():
            counts[status] = count
            seconds += int(work)
        return counts, seconds

    def count_without_record(
        self, organization_id: uuid.UUID, day: date, department_id: uuid.UUID | None, status: EmploymentStatus
    ) -> int:
        stmt = select(func.count()).select_from(Employee).where(
            Employee.organization_id == organization_id,
            Employee.employment_status == status,
            or_(Employee.date_of_joining.is_(None), Employee.date_of_joining <= day),
            ~exists().where(
                Attendance.organization_id == Employee.organization_id,
                Attendance.employee_id == Employee.id,
                Attendance.attendance_date == day,
            ),
        )
        if department_id is not None:
            stmt = stmt.where(Employee.department_id == department_id)
        return self.db.scalar(stmt) or 0

    def count_trackable(
        self, organization_id: uuid.UUID, department_id: uuid.UUID | None
    ) -> int:
        stmt = select(func.count()).select_from(Employee).where(
            Employee.organization_id == organization_id,
            Employee.employment_status.in_([EmploymentStatus.ACTIVE, EmploymentStatus.ON_LEAVE]),
        )
        if department_id is not None:
            stmt = stmt.where(Employee.department_id == department_id)
        return self.db.scalar(stmt) or 0

