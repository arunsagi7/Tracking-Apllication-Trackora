import calendar
import uuid
from collections import Counter, defaultdict
from datetime import UTC, date, datetime, time, timedelta, timezone
from functools import cached_property

from sqlalchemy import false, func, or_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, NotFoundError
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.task import RECURRING_OUTCOMES, Task, TaskPriority, TaskQuality, TaskStatus
from app.models.task_assignment import InterTeamStatus, InterTeamWorkflow, TaskAssignment
from app.models.task_collaboration import TaskRequest, TaskRequestStatus
from app.models.task_timer import PauseType, TaskPauseLog, TimerSession
from app.models.user import User
from app.repositories.attendance_repository import AttendanceRepository
from app.repositories.employee_repository import EmployeeRepository
from app.repositories.task_repository import team_lead_board_clause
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
    WorkScheduleResponse,
    WorkTimelineDayData,
    WorkTimelineEvent,
    WorkTimelineOfficeSchedule,
    WorkTimelineReport,
    WorkTimelineStandardBreak,
)
from app.services import attendance_rules as rules_lib
from app.services.access_policy import can_view_employee
from app.services.task_recurring import finish_past_occurrences, has_past_occurrences, lock_recurring
from app.services.task_work_schedule import get_work_schedule, scheduled_workdays

_OPEN_OVERDUE_EXCLUDE = (TaskStatus.COMPLETED, TaskStatus.CANCELLED, *RECURRING_OUTCOMES)
_IN_REVIEW = (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED)


def _due_between(start: date, end: date):
    """HRMS: a task counts on its due date, or on the day it was assigned when it has none."""
    return or_(Task.due_date.between(start, end), Task.due_date.is_(None) & Task.assigned_date.between(start, end))


def _full_name(employee: Employee) -> str:
    return f"{employee.first_name} {employee.last_name or ''}".strip()


def _rate(part: int, whole: int) -> float:
    return round((part / whole) * 100, 1) if whole else 0.0


class TaskReportService:
    """Read-only task analytics, always scoped to the signed-in user's organization."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.org = user.organization_id

    def _close_past_recurring(self) -> None:
        """Recurring days that are over must not be counted as open work."""
        today = self._today()
        if has_past_occurrences(self.db, self.org, today):
            lock_recurring(self.db, self.org)
            finish_past_occurrences(self.db, self.org, today)
            self.db.commit()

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

    @cached_property
    def schedule(self) -> WorkScheduleResponse:
        return get_work_schedule(self.db, self.org)

    def _today(self) -> date:
        return clock.utcnow().astimezone(self._rules().tz).date()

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

    def _capacity(self, base_conds: list, share_conds: list | None = None) -> CapacityMetrics:
        """Hours due this month vs one person's capacity: the daily target on every scheduled workday.

        ``base_conds`` scopes the tasks counted; ``share_conds`` adds one person's shares of shared tasks.
        """
        today = self._today()
        month_start = today.replace(day=1)
        month_end = today.replace(day=calendar.monthrange(today.year, today.month)[1])
        in_month = _due_between(month_start, month_end)
        assigned = float(self.db.scalar(
            select(func.coalesce(func.sum(Task.allotted_time), 0)).where(*base_conds, in_month)) or 0)
        if share_conds is not None:
            assigned += float(self.db.scalar(
                select(func.coalesce(func.sum(TaskAssignment.allotted_time), 0))
                .join(Task, Task.id == TaskAssignment.task_id).where(*share_conds, in_month)) or 0)
        working_days = scheduled_workdays(today.year, today.month, self.schedule.working_days)
        capacity = round(working_days * self.schedule.daily_target_hours, 1)
        return CapacityMetrics(
            monthly_assigned_hours=round(assigned, 2),
            monthly_working_hours=capacity,
            monthly_working_days=working_days,
            monthly_capacity_percentage=round(assigned / capacity * 100, 1) if capacity else 0.0,
            month_name=today.strftime("%B %Y"),
            daily_work_hours=self.schedule.daily_target_hours,
        )

    def _count_by_kind(self, *conditions) -> dict[str, int]:
        return {
            "normal_tasks": self._count(*conditions, Task.recurring_source_id.is_(None), Task.inter_team_workflow_id.is_(None)),
            "recurring_tasks": self._count(*conditions, Task.recurring_source_id.is_not(None)),
            "interteam_tasks": self._count(*conditions, Task.inter_team_workflow_id.is_not(None)),
            "in_progress": self._count(*conditions, Task.status == TaskStatus.IN_PROGRESS),
        }

    @staticmethod
    def _awaiting_review():
        """Submitted work; an inter-team step waits until its whole workflow is submitted."""
        ready = select(InterTeamWorkflow.id).where(InterTeamWorkflow.status == InterTeamStatus.SUBMITTED)
        return Task.status.in_(_IN_REVIEW) & (
            Task.inter_team_workflow_id.is_(None) | Task.inter_team_workflow_id.in_(ready))

    # ---- admin / manager report -----------------------------------------------------
    def _admin_conditions(
        self, *, employee_id: uuid.UUID | None, status: TaskStatus | None,
        priority: TaskPriority | None, date_from: date | None, date_to: date | None,
    ) -> list:
        conds = [Task.organization_id == self.org]
        # MANAGER = HRMS Admin for tasks: the whole organization, like ADMIN.
        if self.user.role == UserRole.TEAM_LEAD:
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
        self._close_past_recurring()
        conds = self._admin_conditions(
            employee_id=employee_id, status=status, priority=priority, date_from=date_from, date_to=date_to
        )
        total = self._count(*conds)
        completed = self._count(*conds, Task.status == TaskStatus.COMPLETED)
        today = self._today()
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
                **self._count_by_kind(*conds),
                review_pending=self._count(*conds, self._awaiting_review()),
                awaiting_department_approval=self._count(
                    *conds, Task.department_request_status == "pending", Task.status.not_in(RECURRING_OUTCOMES)),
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

    # ---- employee / team lead report -------------------------------------------------
    def _lead_counts(self, employee: Employee) -> tuple[int, int]:
        """A team lead's (submissions awaiting review, department requests awaiting approval)."""
        workers = select(Employee.id).where(Employee.organization_id == self.org, or_(
            Employee.reports_to_user_id == self.user.id,
            Employee.department_id == employee.department_id if employee.department_id else false(),
        ))
        shares = select(TaskAssignment.task_id).where(
            TaskAssignment.employee_id.in_(workers), TaskAssignment.employee_id != employee.id)
        created = select(InterTeamWorkflow.id).where(InterTeamWorkflow.created_by_user_id == self.user.id)
        review_pending = self._count(
            Task.organization_id == self.org, self._awaiting_review(),
            # Nobody reviews their own work, so it is not waiting on them.
            Task.assigned_to_employee_id.is_distinct_from(employee.id),
            or_(Task.assigned_to_employee_id.in_(workers), Task.id.in_(shares),
                Task.reporter_user_id == self.user.id, Task.inter_team_workflow_id.in_(created)),
        )
        awaiting = self._count(
            Task.organization_id == self.org, Task.department_request_status == "pending",
            Task.status.not_in(RECURRING_OUTCOMES),
            or_(Task.department_request_recipient_employee_id == employee.id,
                Task.department_id == employee.department_id if employee.department_id else false()),
        )
        return review_pending, awaiting

    def _requirement_requests(self, employee: Employee) -> dict[str, int]:
        """Unanswered requirement requests this person sent or received; internal = both in their department."""
        pending = self.db.scalars(select(TaskRequest).where(
            TaskRequest.organization_id == self.org, TaskRequest.decision_status == TaskRequestStatus.PENDING,
            or_(TaskRequest.recipient_employee_id == employee.id, TaskRequest.recipient_user_id == self.user.id,
                TaskRequest.created_by_user_id == self.user.id),
        )).all()
        internal = 0
        if pending and employee.department_id is not None:
            colleagues = self.db.execute(select(Employee.id, Employee.user_id).where(
                Employee.organization_id == self.org, Employee.department_id == employee.department_id)).all()
            ids = {row.id for row in colleagues}
            users = {row.user_id for row in colleagues if row.user_id}
            internal = sum(
                r.created_by_user_id in users and (r.recipient_employee_id in ids or r.recipient_user_id in users)
                for r in pending
            )
        return {
            "awaiting_requirement_requests": len(pending), "awaiting_internal_requests": internal,
            "awaiting_external_requests": len(pending) - internal,
        }

    def report_mine(self) -> MyReport:
        """Personal totals (HRMS reports/mine): the person's own tasks plus their share of every shared task."""
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile, so it has no task report")
        self._close_past_recurring()
        conds = [Task.organization_id == self.org, Task.assigned_to_employee_id == employee.id]
        share_conds = [TaskAssignment.organization_id == self.org, TaskAssignment.employee_id == employee.id]
        tasks = self.db.scalars(select(Task).where(*conds)).all()
        shares = self.db.execute(
            select(TaskAssignment, Task).join(Task, Task.id == TaskAssignment.task_id).where(*share_conds)).all()
        rows = [(task, None) for task in tasks] + [(task, share) for share, task in shares]
        rows.sort(key=lambda row: (row[0].assigned_date or date.min, row[0].created_at), reverse=True)

        today = self._today()
        statuses: Counter[TaskStatus] = Counter()
        qualities: Counter[TaskQuality] = Counter()
        ratings: list[int] = []
        overdue = 0
        hours = 0.0
        items: list[MyReportTask] = []
        for task, share in rows:
            work = share or task  # status, time and review live on the share of a shared task
            # Holding or cancelling a shared task applies to everyone on it.
            status = task.status if task.status in (TaskStatus.CANCELLED, TaskStatus.ON_HOLD) else work.status
            statuses[status] += 1
            hours += float(work.total_time_taken or 0)
            if work.quality_of_task is not None:
                qualities[work.quality_of_task] += 1
            if work.rating is not None:
                ratings.append(work.rating)
            if task.due_date is not None and task.due_date < today and status not in _OPEN_OVERDUE_EXCLUDE:
                overdue += 1
            items.append(MyReportTask(
                id=task.id,
                assignment_id=share.id if share else None,
                task_code=task.task_code,
                sub_task_code=task.sub_task_code,
                task_name=task.task_name,
                priority=task.priority,
                status=status,
                total_time_taken=float(work.total_time_taken or 0),
                allotted_time=float(work.allotted_time) if work.allotted_time is not None else None,
                assigned_date=task.assigned_date,
                quality_of_task=work.quality_of_task,
                rating=work.rating,
            ))

        total, completed = len(rows), statuses[TaskStatus.COMPLETED]
        recurring = sum(task.recurring_source_id is not None for task, _ in rows)
        interteam = sum(task.inter_team_workflow_id is not None for task, _ in rows)
        review_pending, awaiting = self._lead_counts(employee) if self.user.role == UserRole.TEAM_LEAD else (0, 0)
        return MyReport(
            summary=MyReportSummary(
                total_tasks=total, completed=completed, completion_rate=_rate(completed, total),
                overdue=overdue, total_hours=round(hours, 2),
                avg_rating=round(sum(ratings) / len(ratings), 2) if ratings else None,
                normal_tasks=total - recurring - interteam, recurring_tasks=recurring, interteam_tasks=interteam,
                in_progress=statuses[TaskStatus.IN_PROGRESS],
                review_pending=review_pending, awaiting_department_approval=awaiting,
                **self._requirement_requests(employee),
                **self._capacity(conds, share_conds).model_dump(),
            ),
            by_status=[ReportStatusCount(status=s, count=c) for s, c in statuses.items()],
            by_quality=[ReportQualityCount(quality=q, count=c) for q, c in qualities.items()],
            tasks=items,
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
                capacity_hours=self.schedule.daily_target_hours if d.weekday() in self.schedule.working_days else 0.0,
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
        if self.user.role == UserRole.TEAM_LEAD:
            employee_query = employee_query.where(
                or_(Employee.user_id == self.user.id, Employee.reports_to_user_id == self.user.id)
            )
        elif self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT):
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
        """Actual timer hours by local work date, scoped to the signed-in manager's team."""
        scoped_employees, chosen_employees = self._scoped_employees(employee_id)
        employee_by_id = {employee.id: employee for employee in scoped_employees}
        chosen_ids = [employee.id for employee in chosen_employees]
        aggregate = employee_id is None and self.user.role not in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT)

        hours_per_day = self.schedule.daily_target_hours
        working_weekdays = self.schedule.working_days
        week_start = week_date - timedelta(days=week_date.weekday())
        week_end = week_start + timedelta(days=6)
        month_start = date(week_date.year, week_date.month, 1)
        month_end = date(week_date.year, week_date.month, calendar.monthrange(week_date.year, week_date.month)[1])

        # Timer sessions are split at organization-local midnight. This means work done
        # yesterday stays on yesterday even when the task is due today.
        tz = self._rules().tz
        range_start = min(week_start, month_start)
        range_end = max(week_end, month_end)
        range_start_utc = datetime.combine(range_start, time.min, tzinfo=tz).astimezone(UTC)
        range_end_utc = datetime.combine(range_end + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC)
        tracked_seconds: dict[tuple[uuid.UUID, date, uuid.UUID], int] = defaultdict(int)
        task_by_id: dict[uuid.UUID, Task] = {}
        if chosen_ids:
            now = clock.utcnow()
            sessions = self.db.execute(
                select(TimerSession, Task)
                .join(Task, Task.id == TimerSession.task_id)
                .where(
                    TimerSession.organization_id == self.org,
                    TimerSession.employee_id.in_(chosen_ids),
                    Task.organization_id == self.org,
                    TimerSession.start_time < range_end_utc,
                    or_(TimerSession.end_time.is_(None), TimerSession.end_time > range_start_utc),
                )
            ).all()
            for session, task in sessions:
                task_by_id[task.id] = task
                start_at = session.start_time
                end_at = session.end_time or now
                if start_at.tzinfo is None:
                    start_at = start_at.replace(tzinfo=UTC)
                if end_at.tzinfo is None:
                    end_at = end_at.replace(tzinfo=UTC)
                start_at = max(start_at.astimezone(UTC), range_start_utc)
                end_at = min(end_at.astimezone(UTC), range_end_utc)
                cursor = start_at
                while cursor < end_at:
                    local_cursor = cursor.astimezone(tz)
                    local_day = local_cursor.date()
                    next_midnight = datetime.combine(local_day + timedelta(days=1), time.min, tzinfo=tz)
                    boundary = min(end_at, next_midnight.astimezone(UTC))
                    seconds = max(0, int((boundary - cursor).total_seconds()))
                    tracked_seconds[(session.employee_id, local_day, task.id)] += seconds
                    cursor = boundary

        def tasks_for_day(person_ids: list[uuid.UUID], day: date) -> list[WeeklyAllocationTask]:
            result = []
            for (person_id, task_day, task_id), seconds in tracked_seconds.items():
                if task_day != day or person_id not in person_ids or seconds <= 0:
                    continue
                task = task_by_id[task_id]
                result.append(WeeklyAllocationTask(
                    id=task.id, task_code=task.task_code, sub_task_code=task.sub_task_code,
                    task_name=task.task_name, allotted_time=float(task.allotted_time or 0),
                    tracked_hours=round(seconds / 3600, 2),
                    assignee_name=_full_name(employee_by_id[person_id]),
                    priority=task.priority, status=task.status,
                ))
            return sorted(result, key=lambda item: (item.assignee_name.lower(), item.task_code))

        weekly_dates = [week_start + timedelta(days=i) for i in range(7)]

        employee_days: list[WeeklyAllocationEmployeeDay] = []
        for employee in chosen_employees:
            full_name = f"{employee.first_name} {employee.last_name or ''}".strip()
            department = employee.department.name if employee.department else ""
            for day in weekly_dates:
                person_tasks = tasks_for_day([employee.id], day)
                employee_days.append(WeeklyAllocationEmployeeDay(
                    employee_id=employee.id, employee_name=full_name, department=department,
                    date=day, day_name=day.strftime("%a"), full_day_name=day.strftime("%A"),
                    is_working_day=day.weekday() in working_weekdays,
                    assigned_hours=round(sum(task.tracked_hours for task in person_tasks), 2),
                    target_hours=hours_per_day if day.weekday() in working_weekdays else 0.0,
                    task_count=len(person_tasks), tasks=person_tasks,
                ))

        employee_count = len(chosen_employees)
        total_working_days = sum(day.weekday() in working_weekdays for day in weekly_dates)
        day_rows: list[WeeklyAllocationDay] = []
        for day in weekly_dates:
            day_tasks = tasks_for_day(chosen_ids, day)
            assigned = round(sum(task.tracked_hours for task in day_tasks), 2)
            working = day.weekday() in working_weekdays
            target = hours_per_day if working else 0.0
            team_target = round(target * employee_count, 2)
            average = round(assigned / max(employee_count, 1), 2)
            day_rows.append(WeeklyAllocationDay(
                date=day, day_name=day.strftime("%a"), full_day_name=day.strftime("%A"),
                is_working_day=working, target_hours=target, team_target_hours=team_target,
                assigned_hours=assigned, average_assigned_hours=average,
                available_hours=round(max(0.0, team_target - assigned) if aggregate else max(0.0, target - assigned), 2),
                overtime_hours=round(max(0.0, assigned - team_target) if aggregate else max(0.0, assigned - target), 2),
                task_count=len(day_tasks), tasks=day_tasks,
            ))

        weekly_assigned = round(sum(row.assigned_hours for row in day_rows), 2)
        weekly_capacity = round(hours_per_day * total_working_days * employee_count, 2)
        month_working_days = scheduled_workdays(week_date.year, week_date.month, working_weekdays)
        month_assigned = round(sum(
            seconds / 3600 for (person_id, task_day, _), seconds in tracked_seconds.items()
            if month_start <= task_day <= month_end and person_id in chosen_ids
        ), 2)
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
        elif self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT):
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
            month_working_days=month_working_days,
            daily_target_hours=hours_per_day, working_day_indices=working_weekdays, days=day_rows, employee_days=employee_days,
        )

    # ---- Projects/Boards overview (Task Management landing) -------------------------
    def task_overview(self) -> TaskOverview:
        """Department -> project task rollup for the Task Management Projects landing.

        Role scope matches the task list: SUPER_ADMIN / ADMIN see the whole organization;
        MANAGER has the same task scope as ADMIN. Buckets are disjoint and sum to task_count.
        Cancelled tasks are counted but excluded from the headline work buckets on the client; recurring days
        that ended missed, expired or rejected are closed without a result, so they are counted with them.
        """
        self._close_past_recurring()
        conds = [Task.organization_id == self.org]
        if self.user.role == UserRole.TEAM_LEAD:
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
            if status == TaskStatus.CANCELLED or status in RECURRING_OUTCOMES:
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
        Role-scoped like the board (MANAGER sees every department, like ADMIN)."""
        self._close_past_recurring()
        base = [Task.organization_id == self.org]
        if not all_projects:
            base.append(Task.project_name == (project_name or ""))
        if self.user.role == UserRole.TEAM_LEAD and department_id is not None:
            # Same rule as the team lead's board: the work of the department's people.
            own = self.user.employee.department_id if self.user.employee else None
            base.append(team_lead_board_clause(self.org, department_id, self.user.id, own == department_id))
        else:
            base.append(Task.department_id.is_(None) if department_id is None else Task.department_id == department_id)
        if recurring is not None:
            base.append(Task.recurring_source_id.is_not(None) if recurring else Task.recurring_source_id.is_(None))
            base.append(Task.inter_team_workflow_id.is_(None))
        if employee_id is not None:
            base.append(Task.assigned_to_employee_id == employee_id)
        if reporter_user_id is not None:
            base.append(Task.reporter_user_id == reporter_user_id)
        if priority is not None:
            base.append(Task.priority == priority)
        if status is not None:
            base.append(Task.status == status)
        if self.user.role == UserRole.TEAM_LEAD and department_id is None:
            return ProjectSummary(total=0, backlog=0, active=0, in_review=0, completed=0, cancelled=0,
                                  completion_percentage=0.0, total_hours=0, allotted_hours=0,
                                  by_status=[], by_priority=[], by_quality=[])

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
            start_time=self.schedule.shift_start,
            end_time=self.schedule.shift_end,
            total_office_hours=self.schedule.shift_hours,
            target_work_hours=self.schedule.daily_target_hours,
            break_allowance_hours=self.schedule.break_allowance_hours,
            break_allowance_minutes=self.schedule.break_allowance_minutes,
            working_days=self.schedule.working_days,
            standard_breaks=[WorkTimelineStandardBreak(**item.model_dump()) for item in self.schedule.breaks],
        )
        target_minutes = self.schedule.daily_target_hours * 60
        break_allowance = self.schedule.break_allowance_minutes

        is_single_employee = employee_id is not None or self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT)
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
            untracked_hours = max(0.0, round(self.schedule.shift_hours - total_logged_hours, 2))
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
                work_target_met=work_secs >= target_minutes * 60,
                break_exceeded=break_secs > break_allowance * 60,
                break_allowance_remaining_minutes=max(0, break_allowance - break_minutes),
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
                    untracked_h = max(0.0, round(self.schedule.shift_hours - total_logged, 2))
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
                        work_target_met=avg_work_mins >= target_minutes,
                        break_exceeded=avg_break_mins > break_allowance,
                        break_allowance_remaining_minutes=max(0, break_allowance - avg_break_mins),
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
