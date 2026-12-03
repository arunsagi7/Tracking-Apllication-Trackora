import calendar
import uuid
from collections import defaultdict
from datetime import date, datetime, time, timedelta

from sqlalchemy import false, func, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, NotFoundError
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import UserRole
from app.models.task import Task, TaskPriority, TaskStatus
from app.models.task_timer import TaskPauseLog, TimerSession
from app.models.user import User
from app.repositories.attendance_repository import AttendanceRepository
from app.repositories.employee_repository import EmployeeRepository
from app.schemas.task import (
    AdminReport,
    AdminReportSummary,
    AllocationPoint,
    CapacityMetrics,
    DepartmentOverview,
    ProjectOverview,
    ProjectSummary,
    ProjectStatusCount,
    ProjectPriorityCount,
    ProjectQualityCount,
    TaskOverview,
    MyReport,
    MyReportSummary,
    ReportDepartmentStat,
    ReportEmployeeStat,
    ReportQualityCount,
    ReportStatusCount,
    TimelinePoint,
)
from app.services import attendance_rules as rules_lib
from app.services.access_policy import can_view_employee, manager_department_id

_OPEN_OVERDUE_EXCLUDE = (TaskStatus.COMPLETED, TaskStatus.CANCELLED)


def _rate(part: int, whole: int) -> float:
    return round((part / whole) * 100, 1) if whole else 0.0


class TaskReportService:
    """Read-only task analytics, always scoped to the signed-in user's organization."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.org = user.organization_id

    def _count(self, *conditions) -> int:
        return self.db.scalar(select(func.count()).select_from(Task).where(*conditions)) or 0

    def _hours(self, *conditions) -> float:
        return float(self.db.scalar(select(func.coalesce(func.sum(Task.total_time_taken), 0)).where(*conditions)) or 0)

    def _avg_rating(self, *conditions) -> float | None:
        avg = self.db.scalar(select(func.avg(Task.rating)).where(*conditions, Task.rating.is_not(None)))
        return round(float(avg), 2) if avg is not None else None

    def _by_status(self, *conditions) -> list[ReportStatusCount]:
        rows = self.db.execute(
            select(Task.status, func.count().label("count")).where(*conditions).group_by(Task.status)
        ).all()
        return [ReportStatusCount(status=s, count=c) for s, c in rows]

    # ---- capacity (current month, derived from the org's attendance settings) -------
    def _rules(self) -> rules_lib.AttendanceRules:
        return rules_lib.rules_from_settings(AttendanceRepository(self.db).get_settings(self.org))

    @staticmethod
    def _hours_per_day(rules: rules_lib.AttendanceRules) -> float:
        return (
            datetime.combine(date.min, rules.end) - datetime.combine(date.min, rules.start)
        ).total_seconds() / 3600

    def _resolve_employee(self, employee_id: uuid.UUID | None) -> Employee:
        """Resolve the employee a dashboard query targets, enforcing role scope.

        No id → the caller's own employee profile. An id → the named employee, but only if the
        caller may view them (self, a manager's department member, or any within an admin's org).
        """
        if employee_id is None:
            if self.user.employee is None:
                raise BusinessRuleError("This account has no employee profile")
            return self.user.employee
        employee = EmployeeRepository(self.db).get(self.org, employee_id)
        if employee is None or not can_view_employee(self.user, employee):
            raise NotFoundError("Employee not found")
        return employee

    def _capacity(self, base_conds: list) -> CapacityMetrics:
        """Current-month assigned hours vs the org's working-time capacity.

        Capacity comes from the organization's attendance settings: the working weekdays and the
        expected daily window (end - start), counted over the current month in the org's time zone.
        ``base_conds`` scopes the assigned-hours sum (org, and the manager's department / the
        employee, as applicable).
        """
        rules = self._rules()
        today_local = clock.utcnow().astimezone(rules.tz).date()
        days_in_month = calendar.monthrange(today_local.year, today_local.month)[1]
        working_days = sum(
            1
            for day in range(1, days_in_month + 1)
            if date(today_local.year, today_local.month, day).weekday() in rules.working_days
        )
        monthly_working_hours = round(working_days * self._hours_per_day(rules), 1)

        month_start = date(today_local.year, today_local.month, 1)
        month_end = date(today_local.year, today_local.month, days_in_month)
        assigned = float(
            self.db.scalar(
                select(func.coalesce(func.sum(Task.allotted_time), 0)).where(
                    *base_conds, Task.assigned_date >= month_start, Task.assigned_date <= month_end
                )
            )
            or 0
        )
        pct = round((assigned / monthly_working_hours) * 100, 1) if monthly_working_hours else 0.0
        return CapacityMetrics(
            monthly_assigned_hours=round(assigned, 1),
            monthly_working_hours=monthly_working_hours,
            monthly_working_days=working_days,
            monthly_capacity_percentage=pct,
            month_name=today_local.strftime("%B %Y"),
        )

    # ---- admin / manager report -----------------------------------------------------
    def _admin_conditions(
        self, *, employee_id: uuid.UUID | None, status: TaskStatus | None,
        priority: TaskPriority | None, date_from: date | None, date_to: date | None,
    ) -> list:
        conds = [Task.organization_id == self.org]
        if self.user.role == UserRole.MANAGER:
            dept = manager_department_id(self.user)
            conds.append(Task.department_id == dept if dept is not None else false())
        if employee_id is not None:
            conds.append(Task.assigned_to_employee_id == employee_id)
        if status is not None:
            conds.append(Task.status == status)
        if priority is not None:
            conds.append(Task.priority == priority)
        if date_from is not None:
            conds.append(Task.assigned_date >= date_from)
        if date_to is not None:
            conds.append(Task.assigned_date <= date_to)
        return conds

    def report_admin(
        self, *, employee_id: uuid.UUID | None = None, status: TaskStatus | None = None,
        priority: TaskPriority | None = None, date_from: date | None = None, date_to: date | None = None,
    ) -> AdminReport:
        conds = self._admin_conditions(
            employee_id=employee_id, status=status, priority=priority, date_from=date_from, date_to=date_to
        )
        total = self._count(*conds)
        completed = self._count(*conds, Task.status == TaskStatus.COMPLETED)
        today = clock.utcnow().date()
        overdue = self._count(*conds, Task.due_date.is_not(None), Task.due_date < today,
                              Task.status.not_in(_OPEN_OVERDUE_EXCLUDE))

        by_employee_rows = self.db.execute(
            select(
                Employee.first_name, Employee.last_name, Employee.employee_code,
                func.count(Task.id).label("count"),
                func.coalesce(func.sum(Task.total_time_taken), 0).label("hours"),
            )
            .join(Employee, Task.assigned_to_employee_id == Employee.id)
            .where(*conds)
            .group_by(Employee.id, Employee.first_name, Employee.last_name, Employee.employee_code)
            .order_by(func.count(Task.id).desc())
        ).all()
        by_employee = [
            ReportEmployeeStat(
                name=first if not last else f"{first} {last}", code=code, count=count, hours=float(hours),
            )
            for first, last, code, count, hours in by_employee_rows
        ]

        by_department_rows = self.db.execute(
            select(
                Department.name,
                func.count(Task.id).label("count"),
                func.coalesce(func.sum(Task.total_time_taken), 0).label("hours"),
            )
            .join(Department, Task.department_id == Department.id)
            .where(*conds)
            .group_by(Department.name)
            .order_by(func.count(Task.id).desc())
        ).all()
        by_department = [ReportDepartmentStat(name=name, count=count, hours=float(hours)) for name, count, hours in by_department_rows]

        # Capacity is always "this month" for the report's scope (org, + manager dept / employee),
        # independent of the status/priority/date filters applied to the task breakdowns.
        capacity = self._capacity(
            self._admin_conditions(
                employee_id=employee_id, status=None, priority=None, date_from=None, date_to=None
            )
        )
        return AdminReport(
            summary=AdminReportSummary(
                total_tasks=total, completed=completed, completion_rate=_rate(completed, total),
                overdue=overdue, total_hours=self._hours(*conds), avg_rating=self._avg_rating(*conds),
                **capacity.model_dump(),
            ),
            by_status=self._by_status(*conds),
            by_employee=by_employee,
            by_department=by_department,
        )

    # ---- employee report ------------------------------------------------------------
    def report_mine(self) -> MyReport:
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile, so it has no task report")
        conds = [Task.organization_id == self.org, Task.assigned_to_employee_id == employee.id]
        total = self._count(*conds)
        completed = self._count(*conds, Task.status == TaskStatus.COMPLETED)

        quality_rows = self.db.execute(
            select(Task.quality_of_task, func.count().label("count"))
            .where(*conds, Task.quality_of_task.is_not(None))
            .group_by(Task.quality_of_task)
        ).all()
        by_quality = [ReportQualityCount(quality=q, count=c) for q, c in quality_rows]

        return MyReport(
            summary=MyReportSummary(
                total_tasks=total, completed=completed, completion_rate=_rate(completed, total),
                total_hours=self._hours(*conds), avg_rating=self._avg_rating(*conds),
                **self._capacity(conds).model_dump(),
            ),
            by_status=self._by_status(*conds),
            by_quality=by_quality,
        )

    # ---- dashboard charts -----------------------------------------------------------
    def work_timeline(self, *, employee_id: uuid.UUID | None = None, days: int = 7) -> list[TimelinePoint]:
        """Per-day work and break seconds for the last ``days`` days (org-local), one employee."""
        employee = self._resolve_employee(employee_id)
        rules = self._rules()
        today_local = clock.utcnow().astimezone(rules.tz).date()
        start_day = today_local - timedelta(days=days - 1)
        window_start = datetime.combine(start_day, time.min, tzinfo=rules.tz)

        work: dict[date, int] = defaultdict(int)
        brk: dict[date, int] = defaultdict(int)
        for session in self.db.scalars(
            select(TimerSession).where(
                TimerSession.organization_id == self.org,
                TimerSession.employee_id == employee.id,
                TimerSession.end_time.is_not(None),
                TimerSession.start_time >= window_start,
            )
        ):
            day = rules_lib.local_date(session.start_time, rules)
            secs = session.duration_seconds
            if secs is None and session.end_time is not None:
                secs = int((session.end_time - session.start_time).total_seconds())
            work[day] += secs or 0
        for pause in self.db.scalars(
            select(TaskPauseLog).where(
                TaskPauseLog.organization_id == self.org,
                TaskPauseLog.employee_id == employee.id,
                TaskPauseLog.end_time.is_not(None),
                TaskPauseLog.start_time >= window_start,
            )
        ):
            day = rules_lib.local_date(pause.start_time, rules)
            secs = pause.duration_seconds
            if secs is None and pause.end_time is not None:
                secs = int((pause.end_time - pause.start_time).total_seconds())
            brk[day] += secs or 0

        return [
            TimelinePoint(
                date=(d := start_day + timedelta(days=i)),
                work_seconds=work.get(d, 0),
                break_seconds=brk.get(d, 0),
            )
            for i in range(days)
        ]

    def assigned_hours(self, *, employee_id: uuid.UUID | None = None, days: int = 7) -> list[AllocationPoint]:
        """Per-day assigned hours vs the org's daily capacity for the last ``days`` days, one employee."""
        employee = self._resolve_employee(employee_id)
        rules = self._rules()
        hours_per_day = round(self._hours_per_day(rules), 1)
        today_local = clock.utcnow().astimezone(rules.tz).date()
        start_day = today_local - timedelta(days=days - 1)

        rows = self.db.execute(
            select(Task.assigned_date, func.coalesce(func.sum(Task.allotted_time), 0))
            .where(
                Task.organization_id == self.org,
                Task.assigned_to_employee_id == employee.id,
                Task.assigned_date >= start_day,
                Task.assigned_date <= today_local,
            )
            .group_by(Task.assigned_date)
        ).all()
        by_day = {d: float(h) for d, h in rows if d is not None}

        return [
            AllocationPoint(
                date=(d := start_day + timedelta(days=i)),
                assigned_hours=round(by_day.get(d, 0.0), 1),
                capacity_hours=hours_per_day if d.weekday() in rules.working_days else 0.0,
            )
            for i in range(days)
        ]

    # ---- Projects/Boards overview (Task Management landing) -------------------------
    def task_overview(self) -> TaskOverview:
        """Department -> project task rollup for the Task Management Projects landing.

        Role scope matches the task list: SUPER_ADMIN / ADMIN see the whole organization;
        a MANAGER sees only their own department. Buckets are disjoint and sum to task_count.
        Cancelled tasks are counted but excluded from the headline work buckets on the client.
        """
        conds = [Task.organization_id == self.org]
        if self.user.role == UserRole.MANAGER:
            dept = manager_department_id(self.user)
            conds.append(Task.department_id == dept if dept is not None else false())

        rows = self.db.execute(
            select(
                Task.department_id,
                Task.project_name,
                Task.status,
                func.count().label("n"),
                func.coalesce(func.sum(Task.total_time_taken), 0).label("hrs"),
                func.coalesce(func.sum(Task.allotted_time), 0).label("alloc"),
            )
            .where(*conds)
            .group_by(Task.department_id, Task.project_name, Task.status)
        ).all()

        # department id -> name (org-scoped); None id is the catch-all "No department".
        dept_names = {
            d_id: name
            for d_id, name in self.db.execute(
                select(Department.id, Department.name).where(Department.organization_id == self.org)
            ).all()
        }

        def _bucket(status: TaskStatus) -> str:
            if status == TaskStatus.NOT_STARTED:
                return "not_started"
            if status in (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED):
                return "in_review"
            if status == TaskStatus.COMPLETED:
                return "completed"
            if status == TaskStatus.ON_HOLD:
                return "on_hold"
            if status == TaskStatus.CANCELLED:
                return "cancelled"
            # IN_PROGRESS, PAUSED, REWORK_NEEDED
            return "in_progress"

        _ZERO = {
            "task_count": 0, "not_started": 0, "in_progress": 0, "in_review": 0,
            "completed": 0, "on_hold": 0, "cancelled": 0, "total_hours": 0.0, "allotted_hours": 0.0,
        }

        # dept_id -> {"projects": {project_name: counts}, "totals": counts}
        tree: dict = {}
        for dept_id, project_name, status, n, hrs, alloc in rows:
            n = int(n)
            hrs = float(hrs)
            alloc = float(alloc)
            bucket = _bucket(status)
            dept = tree.setdefault(dept_id, {"projects": {}, "totals": dict(_ZERO)})
            proj = dept["projects"].setdefault(project_name or "", dict(_ZERO))
            for agg in (proj, dept["totals"]):
                agg["task_count"] += n
                agg[bucket] += n
                agg["total_hours"] += hrs
                agg["allotted_hours"] += alloc

        def _round(agg: dict) -> dict:
            agg = dict(agg)
            agg["total_hours"] = round(agg["total_hours"], 2)
            agg["allotted_hours"] = round(agg["allotted_hours"], 2)
            return agg

        departments: list[DepartmentOverview] = []
        for dept_id, dept in tree.items():
            projects = [
                ProjectOverview(project_name=name, **_round(counts))
                for name, counts in sorted(dept["projects"].items(), key=lambda kv: kv[0].lower())
            ]
            departments.append(
                DepartmentOverview(
                    department_id=dept_id,
                    department_name=dept_names.get(dept_id, "No department"),
                    project_count=len(projects),
                    projects=projects,
                    **_round(dept["totals"]),
                )
            )
        # Named departments first (alphabetical), the "No department" bucket last.
        departments.sort(key=lambda d: (d.department_id is None, d.department_name.lower()))

        return TaskOverview(
            department_count=len(departments),
            project_count=sum(d.project_count for d in departments),
            task_count=sum(d.task_count for d in departments),
            departments=departments,
        )

    # ---- per-project Summary (accurate, pagination-independent) ---------------------
    def project_summary(self, department_id: uuid.UUID | None, project_name: str) -> ProjectSummary:
        """Accurate status/priority/quality aggregates for one department+project, in SQL.
        Role-scoped like the board: a MANAGER only their own department (else all-zero)."""
        zero = ProjectSummary(
            total=0, backlog=0, active=0, in_review=0, completed=0, cancelled=0,
            completion_percentage=0.0, total_hours=0.0, allotted_hours=0.0,
            by_status=[], by_priority=[], by_quality=[],
        )
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None or department_id != own:
                return zero

        base = [Task.organization_id == self.org, Task.project_name == (project_name or "")]
        base.append(Task.department_id.is_(None) if department_id is None else Task.department_id == department_id)

        status_rows = self.db.execute(
            select(Task.status, func.count()).where(*base).group_by(Task.status)
        ).all()
        prio_rows = self.db.execute(
            select(Task.priority, func.count()).where(*base).group_by(Task.priority)
        ).all()
        qual_rows = self.db.execute(
            select(Task.quality_of_task, func.count())
            .where(*base, Task.quality_of_task.is_not(None))
            .group_by(Task.quality_of_task)
        ).all()
        hours = float(self.db.scalar(select(func.coalesce(func.sum(Task.total_time_taken), 0)).where(*base)) or 0)
        allotted = float(self.db.scalar(select(func.coalesce(func.sum(Task.allotted_time), 0)).where(*base)) or 0)

        sc = {s: c for s, c in status_rows}
        total = sum(sc.values())
        backlog = sc.get(TaskStatus.NOT_STARTED, 0) + sc.get(TaskStatus.ON_HOLD, 0)
        active = sc.get(TaskStatus.IN_PROGRESS, 0) + sc.get(TaskStatus.PAUSED, 0) + sc.get(TaskStatus.REWORK_NEEDED, 0)
        in_review = sc.get(TaskStatus.SUBMITTED, 0) + sc.get(TaskStatus.RESUBMITTED, 0)
        completed = sc.get(TaskStatus.COMPLETED, 0)
        cancelled = sc.get(TaskStatus.CANCELLED, 0)

        return ProjectSummary(
            total=total,
            backlog=backlog,
            active=active,
            in_review=in_review,
            completed=completed,
            cancelled=cancelled,
            completion_percentage=round(completed / total * 100, 1) if total else 0.0,
            total_hours=round(hours, 2),
            allotted_hours=round(allotted, 2),
            by_status=[ProjectStatusCount(status=s, count=c) for s, c in status_rows],
            by_priority=[ProjectPriorityCount(priority=pr, count=c) for pr, c in prio_rows],
            by_quality=[ProjectQualityCount(quality=q, count=c) for q, c in qual_rows],
        )
