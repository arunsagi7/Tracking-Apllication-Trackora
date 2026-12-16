import calendar
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta, timezone

from sqlalchemy import false, func, or_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, NotFoundError
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.task import Task, TaskPriority, TaskStatus
from app.models.task_timer import PauseType, TaskPauseLog, TimerSession
from app.models.user import User
from app.repositories.attendance_repository import AttendanceRepository
from app.repositories.employee_repository import EmployeeRepository
from app.schemas.task import (
    AdminReport,
    AdminReportSummary,
    AdminReportTask,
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
    MyReportTask,
    ReportDepartmentStat,
    ReportEmployeeStat,
    ReportQualityCount,
    ReportStatusCount,
    TimelinePoint,
    WeeklyAllocationDay,
    WeeklyAllocationEmployeeDay,
    WeeklyAllocationEmployeeOption,
    WeeklyAllocationReport,
    WeeklyAllocationTask,
    WorkTimelineDayData,
    WorkTimelineEvent,
    WorkTimelineOfficeSchedule,
    WorkTimelineReport,
    WorkTimelineStandardBreak,
)
from app.services import attendance_rules as rules_lib
from app.services.access_policy import can_view_employee, manager_department_id

_OPEN_OVERDUE_EXCLUDE = (TaskStatus.COMPLETED, TaskStatus.CANCELLED)
# Task allocation & capacity use standard production schedule: 8h/day, Mon-Sat (6 days), Sunday always off.
TASK_DAILY_PRODUCTION_HOURS = 8.0
TASK_WORKING_DAYS = frozenset({0, 1, 2, 3, 4, 5})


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
            if date(today_local.year, today_local.month, day).weekday() in TASK_WORKING_DAYS
        )
        monthly_working_hours = round(working_days * TASK_DAILY_PRODUCTION_HOURS, 1)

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
        elif self.user.role == UserRole.TEAM_LEAD:
            admin_ids = select(User.id).where(User.organization_id == self.org, User.role.in_((UserRole.ADMIN, UserRole.SUPER_ADMIN)))
            same_department_lead_ids = select(Employee.user_id).join(User, User.id == Employee.user_id).where(
                Employee.department_id == Task.department_id,
                User.role == UserRole.TEAM_LEAD,
                User.organization_id == self.org,
            )
            conds.append(or_(Task.created_by_user_id.in_(admin_ids), Task.created_by_user_id.in_(same_department_lead_ids)))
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
        scoped_employees, _ = self._scoped_employees()
        employee_options = [
            WeeklyAllocationEmployeeOption(
                id=emp.id,
                name=f"{emp.first_name} {emp.last_name or ''}".strip(),
                department=emp.department.name if emp.department else None,
            )
            for emp in scoped_employees
        ]
        tasks = list(
            self.db.scalars(
                select(Task)
                .where(*conds)
                .order_by(Task.assigned_date.desc().nullslast(), Task.created_at.desc())
            )
        )
        assignee_ids = {t.assigned_to_employee_id for t in tasks if t.assigned_to_employee_id is not None}
        assignees_by_id: dict[uuid.UUID, Employee] = {}
        if assignee_ids:
            for emp in self.db.scalars(select(Employee).where(Employee.id.in_(assignee_ids))):
                assignees_by_id[emp.id] = emp
        assigner_user_ids = {t.assigned_by_user_id for t in tasks if t.assigned_by_user_id is not None}
        assigner_names: dict[uuid.UUID, str] = {}
        if assigner_user_ids:
            for emp in self.db.scalars(
                select(Employee).where(Employee.organization_id == self.org, Employee.user_id.in_(assigner_user_ids))
            ):
                assigner_names[emp.user_id] = f"{emp.first_name} {emp.last_name or ''}".strip()
            missing_user_ids = assigner_user_ids - set(assigner_names.keys())
            if missing_user_ids:
                for usr in self.db.scalars(select(User).where(User.id.in_(missing_user_ids))):
                    local = usr.email.split("@", 1)[0].replace(".", " ").replace("_", " ").title()
                    assigner_names[usr.id] = local

        def _assignee_name(task: Task) -> str | None:
            if task.assigned_to_employee_id is None:
                return None
            emp = assignees_by_id.get(task.assigned_to_employee_id)
            if emp is None:
                return None
            return f"{emp.first_name} {emp.last_name or ''}".strip()

        return AdminReport(
            summary=AdminReportSummary(
                total_tasks=total, completed=completed, completion_rate=_rate(completed, total),
                overdue=overdue, total_hours=self._hours(*conds), avg_rating=self._avg_rating(*conds),
                **capacity.model_dump(),
            ),
            by_status=self._by_status(*conds),
            by_employee=by_employee,
            by_department=by_department,
            employees=employee_options,
            tasks=[
                AdminReportTask(
                    id=t.id,
                    task_code=t.task_code,
                    sub_task_code=t.sub_task_code,
                    task_name=t.task_name,
                    assigned_to_name=_assignee_name(t),
                    assigned_by_name=assigner_names.get(t.assigned_by_user_id) if t.assigned_by_user_id else None,
                    priority=t.priority,
                    status=t.status,
                    total_time_taken=float(t.total_time_taken or 0),
                    allotted_time=float(t.allotted_time) if t.allotted_time is not None else None,
                    assigned_date=t.assigned_date,
                    quality_of_task=t.quality_of_task,
                    rating=t.rating,
                )
                for t in tasks
            ],
        )

    # ---- employee report ------------------------------------------------------------
    def report_mine(self) -> MyReport:
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile, so it has no task report")
        conds = [Task.organization_id == self.org, Task.assigned_to_employee_id == employee.id]
        total = self._count(*conds)
        completed = self._count(*conds, Task.status == TaskStatus.COMPLETED)
        today = clock.utcnow().astimezone(self._rules().tz).date()
        overdue = self._count(
            *conds, Task.due_date.is_not(None), Task.due_date < today,
            Task.status.not_in(_OPEN_OVERDUE_EXCLUDE),
        )

        quality_rows = self.db.execute(
            select(Task.quality_of_task, func.count().label("count"))
            .where(*conds, Task.quality_of_task.is_not(None))
            .group_by(Task.quality_of_task)
        ).all()
        by_quality = [ReportQualityCount(quality=q, count=c) for q, c in quality_rows]
        tasks = self.db.scalars(
            select(Task)
            .where(*conds)
            .order_by(Task.assigned_date.desc().nullslast(), Task.created_at.desc())
        ).all()

        return MyReport(
            summary=MyReportSummary(
                total_tasks=total, completed=completed, completion_rate=_rate(completed, total),
                overdue=overdue, total_hours=self._hours(*conds), avg_rating=self._avg_rating(*conds),
                **self._capacity(conds).model_dump(),
            ),
            by_status=self._by_status(*conds),
            by_quality=by_quality,
            tasks=[
                MyReportTask(
                    id=task.id,
                    task_code=task.task_code,
                    sub_task_code=task.sub_task_code,
                    task_name=task.task_name,
                    priority=task.priority,
                    status=task.status,
                    total_time_taken=float(task.total_time_taken or 0),
                    allotted_time=float(task.allotted_time) if task.allotted_time is not None else None,
                    assigned_date=task.assigned_date,
                    quality_of_task=task.quality_of_task,
                    rating=task.rating,
                )
                for task in tasks
            ],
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
        hours_per_day = TASK_DAILY_PRODUCTION_HOURS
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
                capacity_hours=hours_per_day if d.weekday() in TASK_WORKING_DAYS else 0.0,
            )
            for i in range(days)
        ]

    def _scoped_employees(
        self, employee_id: uuid.UUID | None = None
    ) -> tuple[list[Employee], list[Employee]]:
        """Return (all_scoped_employees, chosen_employees) enforcing role & tenant visibility."""
        employee_query = select(Employee).where(
            Employee.organization_id == self.org,
            Employee.employment_status == EmploymentStatus.ACTIVE,
        )
        if self.user.role == UserRole.MANAGER:
            department_id = manager_department_id(self.user)
            employee_query = employee_query.where(
                Employee.department_id == department_id if department_id is not None else false()
            )
        elif self.user.role == UserRole.TEAM_LEAD:
            employee_query = employee_query.where(
                or_(Employee.user_id == self.user.id, Employee.reports_to_user_id == self.user.id)
            )
        elif self.user.role == UserRole.EMPLOYEE:
            own_employee = self.user.employee
            if own_employee is None:
                raise BusinessRuleError("This account has no employee profile")
            employee_query = employee_query.where(Employee.id == own_employee.id)

        scoped_employees = list(self.db.scalars(employee_query.order_by(Employee.first_name, Employee.last_name)))
        employee_by_id = {employee.id: employee for employee in scoped_employees}
        if employee_id is not None and employee_id not in employee_by_id:
            raise NotFoundError("Employee not found")
        chosen_employees = [employee_by_id[employee_id]] if employee_id else scoped_employees
        return scoped_employees, chosen_employees

    def weekly_allocation(
        self, *, week_date: date, employee_id: uuid.UUID | None = None
    ) -> WeeklyAllocationReport:
        """Weekly due-date allocation, scoped to the signed-in manager's team."""
        scoped_employees, chosen_employees = self._scoped_employees(employee_id)
        employee_by_id = {employee.id: employee for employee in scoped_employees}
        chosen_ids = [employee.id for employee in chosen_employees]
        aggregate = employee_id is None and self.user.role != UserRole.EMPLOYEE

        hours_per_day = TASK_DAILY_PRODUCTION_HOURS
        week_start = week_date - timedelta(days=week_date.weekday())
        week_end = week_start + timedelta(days=6)
        month_start = date(week_date.year, week_date.month, 1)
        month_end = date(week_date.year, week_date.month, calendar.monthrange(week_date.year, week_date.month)[1])

        if chosen_ids:
            tasks = list(self.db.scalars(
                select(Task).where(
                    Task.organization_id == self.org,
                    Task.assigned_to_employee_id.in_(chosen_ids),
                    or_(
                        Task.due_date.between(week_start, week_end),
                        Task.due_date.is_(None) & Task.assigned_date.between(week_start, week_end),
                    ),
                ).order_by(Task.due_date, Task.assigned_date, Task.created_at)
            ))
            month_tasks = list(self.db.scalars(
                select(Task).where(
                    Task.organization_id == self.org,
                    Task.assigned_to_employee_id.in_(chosen_ids),
                    or_(
                        Task.due_date.between(month_start, month_end),
                        Task.due_date.is_(None) & Task.assigned_date.between(month_start, month_end),
                    ),
                )
            ))
        else:
            tasks, month_tasks = [], []

        def allocation_date(task: Task) -> date | None:
            return task.due_date or task.assigned_date

        def to_task(task: Task) -> WeeklyAllocationTask:
            employee = employee_by_id[task.assigned_to_employee_id]
            return WeeklyAllocationTask(
                id=task.id, task_code=task.task_code, sub_task_code=task.sub_task_code,
                task_name=task.task_name, allotted_time=float(task.allotted_time or 0),
                assignee_name=f"{employee.first_name} {employee.last_name or ''}".strip(),
                priority=task.priority, status=task.status,
            )

        weekly_dates = [week_start + timedelta(days=i) for i in range(7)]
        tasks_by_employee_day: dict[tuple[uuid.UUID, date], list[Task]] = defaultdict(list)
        for task in tasks:
            task_day = allocation_date(task)
            if task_day is not None:
                tasks_by_employee_day[(task.assigned_to_employee_id, task_day)].append(task)

        employee_days: list[WeeklyAllocationEmployeeDay] = []
        for employee in chosen_employees:
            full_name = f"{employee.first_name} {employee.last_name or ''}".strip()
            department = employee.department.name if employee.department else ""
            for day in weekly_dates:
                day_tasks = tasks_by_employee_day.get((employee.id, day), [])
                employee_days.append(WeeklyAllocationEmployeeDay(
                    employee_id=employee.id, employee_name=full_name, department=department,
                    date=day, day_name=day.strftime("%a"), full_day_name=day.strftime("%A"),
                    is_working_day=day.weekday() in TASK_WORKING_DAYS,
                    assigned_hours=round(sum(float(task.allotted_time or 0) for task in day_tasks), 2),
                    target_hours=hours_per_day if day.weekday() in TASK_WORKING_DAYS else 0.0,
                    task_count=len(day_tasks), tasks=[to_task(task) for task in day_tasks],
                ))

        employee_count = len(chosen_employees)
        total_working_days = sum(day.weekday() in TASK_WORKING_DAYS for day in weekly_dates)
        day_rows: list[WeeklyAllocationDay] = []
        for day in weekly_dates:
            day_tasks = [task for task in tasks if allocation_date(task) == day]
            assigned = round(sum(float(task.allotted_time or 0) for task in day_tasks), 2)
            working = day.weekday() in TASK_WORKING_DAYS
            target = hours_per_day if working else 0.0
            team_target = round(target * employee_count, 2)
            average = round(assigned / max(employee_count, 1), 2)
            day_rows.append(WeeklyAllocationDay(
                date=day, day_name=day.strftime("%a"), full_day_name=day.strftime("%A"),
                is_working_day=working, target_hours=target, team_target_hours=team_target,
                assigned_hours=assigned, average_assigned_hours=average,
                available_hours=round(max(0.0, team_target - assigned) if aggregate else max(0.0, target - assigned), 2),
                overtime_hours=round(max(0.0, assigned - team_target) if aggregate else max(0.0, assigned - target), 2),
                task_count=len(day_tasks), tasks=[to_task(task) for task in day_tasks],
            ))

        weekly_assigned = round(sum(row.assigned_hours for row in day_rows), 2)
        weekly_capacity = round(hours_per_day * total_working_days * employee_count, 2)
        month_working_days = sum(
            date(week_date.year, week_date.month, day).weekday() in TASK_WORKING_DAYS
            for day in range(1, month_end.day + 1)
        )
        month_assigned = round(sum(float(task.allotted_time or 0) for task in month_tasks), 2)
        month_capacity = round(hours_per_day * month_working_days * employee_count, 2)
        days_meeting_target = sum(
            row.is_working_day and (row.average_assigned_hours if aggregate else row.assigned_hours) >= hours_per_day
            for row in day_rows
        )

        if employee_id:
            selected = chosen_employees[0]
            actor_name = f"{selected.first_name} {selected.last_name or ''}".strip()
        elif self.user.role == UserRole.TEAM_LEAD:
            actor_name = "My Team"
        elif self.user.role == UserRole.MANAGER:
            actor_name = "My Department"
        elif self.user.role == UserRole.EMPLOYEE:
            employee = chosen_employees[0] if chosen_employees else self.user.employee
            actor_name = f"{employee.first_name} {employee.last_name or ''}".strip() if employee else "My Tasks"
        else:
            actor_name = "All Employees"

        return WeeklyAllocationReport(
            actor_name=actor_name, selected_employee_id=employee_id,
            is_aggregate=aggregate, active_employee_count=employee_count,
            employees=[WeeklyAllocationEmployeeOption(
                id=employee.id,
                name=f"{employee.first_name} {employee.last_name or ''}".strip(),
                department=employee.department.name if employee.department else None,
            ) for employee in scoped_employees],
            week_start=week_start, week_end=week_end,
            week_label=f"{week_start.strftime('%d %b')} - {week_end.strftime('%d %b %Y')}",
            total_week_assigned_hours=weekly_assigned,
            average_week_assigned_hours=round(weekly_assigned / max(employee_count, 1), 2),
            total_week_capacity_hours=weekly_capacity,
            week_capacity_percentage=round(weekly_assigned / weekly_capacity * 100, 1) if weekly_capacity else 0.0,
            total_working_days=total_working_days,
            days_meeting_target=days_meeting_target,
            month_name=week_date.strftime('%B %Y'), month_assigned_hours=month_assigned,
            month_capacity_hours=month_capacity,
            month_capacity_percentage=round(month_assigned / month_capacity * 100, 1) if month_capacity else 0.0,
            month_remaining_hours=round(max(0.0, month_capacity - month_assigned), 2),
            month_working_days=month_working_days, days=day_rows, employee_days=employee_days,
        )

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
        elif self.user.role == UserRole.TEAM_LEAD:
            conds.append(Task.assigned_to_employee_id.in_(
                select(Employee.id).where(Employee.reports_to_user_id == self.user.id)
            ))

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
    def project_summary(
        self, department_id: uuid.UUID | None, project_name: str, employee_id: uuid.UUID | None = None,
        *, all_projects: bool = False, recurring: bool | None = None,
        reporter_user_id: uuid.UUID | None = None, priority: TaskPriority | None = None,
        status: TaskStatus | None = None,
    ) -> ProjectSummary:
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

        base = [Task.organization_id == self.org]
        if not all_projects:
            base.append(Task.project_name == (project_name or ""))
        base.append(Task.department_id.is_(None) if department_id is None else Task.department_id == department_id)
        if recurring is not None:
            base.append(Task.recurring_source_id.is_not(None) if recurring else Task.recurring_source_id.is_(None))
        if employee_id is not None:
            base.append(Task.assigned_to_employee_id == employee_id)
        if reporter_user_id is not None:
            base.append(Task.reporter_user_id == reporter_user_id)
        if priority is not None:
            base.append(Task.priority == priority)
        if status is not None:
            base.append(Task.status == status)
        if self.user.role == UserRole.TEAM_LEAD:
            department_lead_ids = select(Employee.user_id).join(User, User.id == Employee.user_id).where(
                Employee.department_id == department_id,
                User.role == UserRole.TEAM_LEAD,
                User.organization_id == self.org,
            )
            admin_ids = select(User.id).where(User.organization_id == self.org, User.role.in_((UserRole.ADMIN, UserRole.SUPER_ADMIN)))
            base.append(or_(Task.created_by_user_id.in_(admin_ids), Task.created_by_user_id.in_(department_lead_ids)))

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

    # ---- Detailed Work & Break Timeline (HRMS Daily Work & Break Time Overview) --------
    def detailed_work_timeline(
        self,
        *,
        target_date: date | None = None,
        mode: str = "day",
        employee_id: uuid.UUID | None = None,
        tz_offset: int | None = None,
    ) -> WorkTimelineReport:
        """Chronological work sessions, breaks, and other pauses for stacked charts and punch ribbons."""
        rules = self._rules()
        if tz_offset is not None:
            clamped_offset = max(-840, min(840, tz_offset))
            tz = timezone(timedelta(minutes=-clamped_offset))
        else:
            tz = rules.tz

        now_utc = clock.utcnow()
        resolved_date = target_date or now_utc.astimezone(tz).date()

        scoped_employees, chosen_employees = self._scoped_employees(employee_id)
        employee_options = [
            WeeklyAllocationEmployeeOption(
                id=emp.id,
                name=f"{emp.first_name} {emp.last_name or ''}".strip(),
                department=emp.department.name if emp.department else None,
            )
            for emp in scoped_employees
        ]

        schedule = WorkTimelineOfficeSchedule(
            start_time="09:30",
            end_time="18:30",
            total_office_hours=9.0,
            target_work_hours=8.0,
            break_allowance_hours=1.0,
            standard_breaks=[
                WorkTimelineStandardBreak(name="Morning Refreshment", start="10:45", end="11:00", duration_minutes=15),
                WorkTimelineStandardBreak(
                    name="Lunch Break", start="13:30", end="14:00",
                    alt_start="14:00", alt_end="14:30", duration_minutes=30,
                ),
                WorkTimelineStandardBreak(name="Evening Refreshment", start="16:45", end="17:00", duration_minutes=15),
            ],
        )

        is_single_employee = employee_id is not None or self.user.role == UserRole.EMPLOYEE
        effective_mode = "week" if mode == "week" else "day"
        if effective_mode == "week":
            window_days = [resolved_date - timedelta(days=i) for i in range(6, -1, -1)]
        else:
            window_days = [resolved_date]

        window_start_utc = datetime.combine(window_days[0], time.min, tzinfo=tz).astimezone(UTC)
        window_end_utc = datetime.combine(window_days[-1], time.max, tzinfo=tz).astimezone(UTC)
        chosen_ids = [emp.id for emp in chosen_employees]

        def _aware(dt: datetime) -> datetime:
            return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)

        sessions_by_emp_day: dict[tuple[uuid.UUID, date], list[tuple[TimerSession, Task]]] = defaultdict(list)
        pauses_by_emp_day: dict[tuple[uuid.UUID, date], list[tuple[TaskPauseLog, Task]]] = defaultdict(list)

        if chosen_ids:
            session_rows = self.db.execute(
                select(TimerSession, Task)
                .join(Task, TimerSession.task_id == Task.id)
                .where(
                    TimerSession.organization_id == self.org,
                    TimerSession.employee_id.in_(chosen_ids),
                    TimerSession.start_time >= window_start_utc,
                    TimerSession.start_time <= window_end_utc,
                )
                .order_by(TimerSession.start_time)
            ).all()
            for session, task in session_rows:
                local_day = _aware(session.start_time).astimezone(tz).date()
                sessions_by_emp_day[(session.employee_id, local_day)].append((session, task))

            pause_rows = self.db.execute(
                select(TaskPauseLog, Task)
                .join(Task, TaskPauseLog.task_id == Task.id)
                .where(
                    TaskPauseLog.organization_id == self.org,
                    TaskPauseLog.employee_id.in_(chosen_ids),
                    TaskPauseLog.start_time >= window_start_utc,
                    TaskPauseLog.start_time <= window_end_utc,
                )
                .order_by(TaskPauseLog.start_time)
            ).all()
            for pause, task in pause_rows:
                local_day = _aware(pause.start_time).astimezone(tz).date()
                pauses_by_emp_day[(pause.employee_id, local_day)].append((pause, task))

        def _build_day(emp: Employee, day_date: date) -> WorkTimelineDayData:
            emp_name = f"{emp.first_name} {emp.last_name or ''}".strip()
            dept_name = emp.department.name if emp.department else ""
            events: list[WorkTimelineEvent] = []
            work_secs = 0
            break_secs = 0
            other_secs = 0

            for session, task in sessions_by_emp_day.get((emp.id, day_date), []):
                start_aware = _aware(session.start_time)
                end_aware = _aware(session.end_time) if session.end_time is not None else now_utc
                dur = session.duration_seconds if session.duration_seconds is not None else int(
                    (end_aware - start_aware).total_seconds()
                )
                dur = max(0, dur)
                work_secs += dur
                events.append(WorkTimelineEvent(
                    id=f"work-{session.id}",
                    type="work",
                    task_id=task.id,
                    task_code=task.task_code,
                    sub_task_code=task.sub_task_code,
                    task_name=task.task_name,
                    start_time=start_aware.astimezone(tz),
                    end_time=end_aware.astimezone(tz),
                    duration_seconds=dur,
                    duration_minutes=round(dur / 60.0, 1),
                    label=task.task_name,
                    is_active=session.end_time is None,
                ))

            for pause, task in pauses_by_emp_day.get((emp.id, day_date), []):
                start_aware = _aware(pause.start_time)
                end_aware = _aware(pause.end_time) if pause.end_time is not None else now_utc
                dur = pause.duration_seconds if pause.duration_seconds is not None else int(
                    (end_aware - start_aware).total_seconds()
                )
                dur = max(0, dur)
                ev_type = "break" if pause.pause_type == PauseType.BREAK else "another_reason"
                if ev_type == "break":
                    break_secs += dur
                else:
                    other_secs += dur
                label = pause.reason.strip() if pause.reason and pause.reason.strip() else (
                    "Break" if ev_type == "break" else "Pause"
                )
                events.append(WorkTimelineEvent(
                    id=f"pause-{pause.id}",
                    type=ev_type,
                    task_id=task.id,
                    task_code=task.task_code,
                    sub_task_code=task.sub_task_code,
                    task_name=task.task_name,
                    start_time=start_aware.astimezone(tz),
                    end_time=end_aware.astimezone(tz),
                    duration_seconds=dur,
                    duration_minutes=round(dur / 60.0, 1),
                    label=label,
                    break_option=pause.break_option or "",
                    break_duration_minutes=pause.break_duration_minutes,
                    reason=pause.reason or "",
                    is_active=pause.end_time is None,
                ))

            events.sort(key=lambda ev: ev.start_time)

            work_hours = round(work_secs / 3600.0, 2)
            break_hours = round(break_secs / 3600.0, 2)
            another_reason_hours = round(other_secs / 3600.0, 2)
            total_logged_hours = round(work_hours + break_hours + another_reason_hours, 2)
            untracked_hours = max(0.0, round(9.0 - total_logged_hours, 2))
            break_minutes = int(round(break_secs / 60.0))

            return WorkTimelineDayData(
                date=day_date,
                day_name=day_date.strftime("%a, %d %b"),
                actor_id=emp.id,
                actor_name=emp_name,
                department=dept_name,
                work_hours=work_hours,
                work_minutes=int(round(work_secs / 60.0)),
                break_hours=break_hours,
                break_minutes=break_minutes,
                another_reason_hours=another_reason_hours,
                another_reason_minutes=int(round(other_secs / 60.0)),
                untracked_hours=untracked_hours,
                untracked_minutes=int(round(untracked_hours * 60.0)),
                total_logged_hours=total_logged_hours,
                work_target_met=work_secs >= (8 * 3600),
                break_exceeded=break_secs > 3600,
                break_allowance_remaining_minutes=max(0, 60 - break_minutes),
                events=events,
            )

        if not is_single_employee:
            if effective_mode == "week":
                team_count = max(1, len(chosen_employees))
                days_data: list[WorkTimelineDayData] = []
                for d in window_days:
                    emp_days = [_build_day(emp, d) for emp in chosen_employees]
                    avg_work_mins = int(round(sum(ed.work_minutes for ed in emp_days) / team_count))
                    avg_break_mins = int(round(sum(ed.break_minutes for ed in emp_days) / team_count))
                    avg_other_mins = int(round(sum(ed.another_reason_minutes for ed in emp_days) / team_count))
                    avg_work_h = round(sum(ed.work_hours for ed in emp_days) / team_count, 2)
                    avg_break_h = round(sum(ed.break_hours for ed in emp_days) / team_count, 2)
                    avg_other_h = round(sum(ed.another_reason_hours for ed in emp_days) / team_count, 2)
                    total_logged = round(avg_work_h + avg_break_h + avg_other_h, 2)
                    untracked_h = max(0.0, round(9.0 - total_logged, 2))
                    days_data.append(WorkTimelineDayData(
                        date=d,
                        day_name=d.strftime("%a, %d %b"),
                        actor_id=chosen_employees[0].id if chosen_employees else self.user.id,
                        actor_name="All Employees",
                        department="",
                        work_hours=avg_work_h,
                        work_minutes=avg_work_mins,
                        break_hours=avg_break_h,
                        break_minutes=avg_break_mins,
                        another_reason_hours=avg_other_h,
                        another_reason_minutes=avg_other_mins,
                        untracked_hours=untracked_h,
                        untracked_minutes=int(round(untracked_h * 60)),
                        total_logged_hours=total_logged,
                        work_target_met=avg_work_mins >= 480,
                        break_exceeded=avg_break_mins > 60,
                        break_allowance_remaining_minutes=max(0, 60 - avg_break_mins),
                        events=[],
                    ))
                return WorkTimelineReport(
                    view_type="week",
                    date=resolved_date,
                    office_schedule=schedule,
                    employees_options=employee_options,
                    days=days_data,
                    current_day=days_data[-1] if days_data else None,
                )

            employees_data = [_build_day(emp, resolved_date) for emp in chosen_employees]
            return WorkTimelineReport(
                view_type="all_employees",
                date=resolved_date,
                office_schedule=schedule,
                employees_options=employee_options,
                employees=employees_data,
            )

        target_emp = chosen_employees[0] if chosen_employees else None
        if target_emp is None:
            return WorkTimelineReport(
                view_type="day",
                date=resolved_date,
                office_schedule=schedule,
                employees_options=employee_options,
            )

        if effective_mode == "week":
            days_data = [_build_day(target_emp, d) for d in window_days]
            return WorkTimelineReport(
                view_type="week",
                date=resolved_date,
                office_schedule=schedule,
                employees_options=employee_options,
                days=days_data,
                current_day=days_data[-1] if days_data else None,
            )

        day_data = _build_day(target_emp, resolved_date)
        return WorkTimelineReport(
            view_type="day",
            date=resolved_date,
            office_schedule=schedule,
            employees_options=employee_options,
            data=day_data,
        )
