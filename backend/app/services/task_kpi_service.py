"""HRMS task KPI: the weekly score of normal work, and monthly targets for recurring work.

Weekly score (non-recurring tasks: normal, inter-team and AdOps), by the Monday-start week of the due date:
  hours worked against hours assigned 40%, tasks completed 30%, review quality 30%. A part with no data is left
  out and the others carry its weight. An admin may replace a week's score by hand.
Recurring targets count one employee's approved occurrences of a project in a calendar month.

Admins and managers see everyone and manage the settings; everybody else sees only their own rows.
"""

import calendar
import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload

from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.task import Task, TaskQuality, TaskStatus
from app.models.task_assignment import TaskAssignment
from app.models.task_kpi import RecurringKpiTarget, WeeklyKpiOverride
from app.models.user import User
from app.schemas.task_kpi import (
    KpiEmployee, KpiMonth, KpiWeek, KpiYearSummary, NormalWeeklyKpi, NormalWeeklyKpiRow, RecurringKpiGroup,
    RecurringKpiMonth, RecurringKpiTargetCreate, RecurringKpiTargetUpdate, WeeklyKpiOverrideInput,
    WeeklyKpiOverrideResponse,
)
from app.services.task_report_service import TaskReportService

_ADMIN_ROLES = (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER)
_QUALITY_PERCENT = {
    TaskQuality.EXCELLENT: 100.0, TaskQuality.GOOD: 80.0, TaskQuality.SATISFACTORY: 60.0,
    TaskQuality.BELOW_EXPECTATIONS: 40.0, TaskQuality.UNSATISFACTORY: 20.0,
}
_HIKE_BANDS = ((60, 0), (70, 2), (80, 4), (90, 6))  # below this annual KPI -> recommended hike %
_INCENTIVE_BANDS = ((80, 0), (90, 2), (100, 4))  # below this score -> incentive %


def _week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def _band(value: float, bands: tuple[tuple[int, int], ...], top: int) -> int:
    return next((result for limit, result in bands if value < limit), top)


def _quality_percent(rating: int | None, quality: TaskQuality | None) -> float | None:
    if rating is not None:
        return min(100.0, max(0.0, float(rating) * 20))
    return _QUALITY_PERCENT.get(quality)


@dataclass
class _Totals:
    assigned_tasks: int = 0
    completed_tasks: int = 0
    assigned_hours: float = 0.0
    worked_hours: float = 0.0
    quality_total: float = 0.0
    rated_tasks: int = 0

    def add(self, work: Task | TaskAssignment) -> None:
        self.assigned_tasks += 1
        self.assigned_hours += float(work.allotted_time or 0)
        self.worked_hours += float(work.total_time_taken or 0)
        if work.status == TaskStatus.COMPLETED:
            self.completed_tasks += 1
            quality = _quality_percent(work.rating, work.quality_of_task)
            if quality is not None:
                self.rated_tasks += 1
                self.quality_total += quality

    def merge(self, other: "_Totals") -> None:
        for name in self.__dataclass_fields__:
            setattr(self, name, getattr(self, name) + getattr(other, name))

    def scores(self) -> dict[str, float | None]:
        hours = min(100.0, round(round(self.worked_hours, 1) / self.assigned_hours * 100, 1)) if self.assigned_hours else None
        completion = round(self.completed_tasks / self.assigned_tasks * 100, 1) if self.assigned_tasks else None
        quality = round(self.quality_total / self.rated_tasks, 1) if self.rated_tasks else None
        parts = [(v, weight) for v, weight in ((hours, 40), (completion, 30), (quality, 30)) if v is not None]
        weight = sum(w for _, w in parts)
        return {
            "hours_percentage": hours, "completion_percentage": completion, "quality_percentage": quality,
            "score": round(sum(v * w for v, w in parts) / weight, 1) if weight else None,
        }

    def counts(self) -> dict:
        return {
            "assigned_hours": round(self.assigned_hours, 1), "worked_hours": round(self.worked_hours, 1),
            "assigned_tasks": self.assigned_tasks, "completed_tasks": self.completed_tasks,
            "average_rating": round(self.quality_total / self.rated_tasks / 20, 2) if self.rated_tasks else None,
        }


@dataclass
class _Month:
    label: str
    weeks: list[KpiWeek] = field(default_factory=list)


class TaskKpiService(TaskReportService):
    # ---- who ------------------------------------------------------------------------
    def _is_admin(self) -> bool:
        return self.user.role in _ADMIN_ROLES

    def _require_admin(self) -> None:
        if not self._is_admin():
            raise ForbiddenError("Only admins and managers can manage KPI settings.")

    def _only_employee(self) -> uuid.UUID | None:
        """None for admins (everyone); otherwise the signed-in person's own employee id."""
        if self._is_admin():
            return None
        if self.user.employee is None:
            raise ForbiddenError("Employee access only.")
        return self.user.employee.id

    def _people(self, employee_ids: set[uuid.UUID]) -> dict[uuid.UUID, KpiEmployee]:
        rows = self.db.execute(
            select(Employee, User.role).outerjoin(User, User.id == Employee.user_id)
            .options(joinedload(Employee.department))
            .where(Employee.organization_id == self.org, Employee.id.in_(employee_ids))
        ).unique().all()
        return {
            e.id: KpiEmployee(
                id=e.id, employee_code=e.employee_code or "", name=f"{e.first_name} {e.last_name or ''}".strip(),
                department_id=e.department_id, department=e.department.name if e.department else "", role=role,
            ) for e, role in rows
        }

    def _employee(self, employee_id: uuid.UUID) -> Employee:
        employee = self.db.scalar(select(Employee).where(
            Employee.organization_id == self.org, Employee.id == employee_id))
        if employee is None:
            raise NotFoundError("Employee not found.")
        return employee

    # ---- normal work: weekly score --------------------------------------------------
    def normal_weekly(self, year: int | None = None, employee_id: uuid.UUID | None = None) -> NormalWeeklyKpi:
        only = self._only_employee()
        if self._is_admin() and employee_id is not None:
            self._employee(employee_id)
            only = employee_id
        today = self._today()
        year = year or today.year
        first_week, year_end = _week_start(date(year, 1, 1)), date(year, 12, 31)
        last_week = _week_start(year_end)
        work = self._weekly_work(only, first_week, last_week)
        employee_ids = set(work)
        if only is not None:
            employee_ids.add(only)
        else:
            employee_ids.update(self.db.scalars(select(Employee.id).where(
                Employee.organization_id == self.org, Employee.employment_status == EmploymentStatus.ACTIVE,
            )))
        people = self._people(employee_ids)
        overrides = {
            (o.employee_id, o.week_start): float(o.percentage)
            for o in self.db.scalars(select(WeeklyKpiOverride).where(
                WeeklyKpiOverride.organization_id == self.org,
                WeeklyKpiOverride.week_start.between(first_week, last_week)))
        }
        rows = [
            self._weekly_row(person, work.get(employee_id, {}), overrides, year, today, first_week, last_week)
            for employee_id, person in people.items()
        ]
        rows.sort(key=lambda row: row.employee.name.casefold())
        return NormalWeeklyKpi(data=rows, year=year, available_years=[today.year - i for i in range(4)])

    def _weekly_work(
        self, only: uuid.UUID | None, first_week: date, last_week: date,
    ) -> dict[uuid.UUID, dict[date, _Totals]]:
        """Totals per employee and week. A shared task counts for each person with their own share."""
        work: dict[uuid.UUID, dict[date, _Totals]] = {}

        def add(employee_id: uuid.UUID, day: date | None, item: Task | TaskAssignment) -> None:
            if day is not None and first_week <= day <= last_week + timedelta(days=6):
                work.setdefault(employee_id, {}).setdefault(_week_start(day), _Totals()).add(item)

        common = (Task.organization_id == self.org, Task.recurring_source_id.is_(None), Task.status != TaskStatus.CANCELLED)
        shared = select(TaskAssignment.id).where(TaskAssignment.task_id == Task.id).exists()
        day = func.coalesce(Task.due_date, Task.assigned_date)
        own = select(Task).where(*common, Task.assigned_to_employee_id.is_not(None), ~shared,
                                 day.between(first_week, last_week + timedelta(days=6)))
        shares = select(TaskAssignment, Task.due_date).join(Task, Task.id == TaskAssignment.task_id).where(
            *common, or_(Task.due_date.is_(None),
                         Task.due_date.between(first_week, last_week + timedelta(days=6))))
        if only is not None:
            own = own.where(Task.assigned_to_employee_id == only)
            shares = shares.where(TaskAssignment.employee_id == only)
        for task in self.db.scalars(own):
            add(task.assigned_to_employee_id, task.due_date or task.assigned_date, task)
        tz = self._rules().tz
        for share, due_date in self.db.execute(shares):
            add(share.employee_id, due_date or share.created_at.astimezone(tz).date(), share)
        return work

    def _weekly_row(
        self, person: KpiEmployee, work: dict[date, _Totals], overrides: dict[tuple[uuid.UUID, date], float],
        year: int, today: date, first_week: date, last_week: date,
    ) -> NormalWeeklyKpiRow:
        this_week = _week_start(today)
        months: dict[str, _Month] = {}
        annual = _Totals()
        current = None
        start = first_week
        while start <= last_week:
            # A week belongs to the month (and year) of its Thursday; the running week always shows this year.
            anchor = start + timedelta(days=3)
            if anchor.year != year and year == today.year and start == this_week:
                anchor = today
            if anchor.year == year:
                totals = work.get(start, _Totals())
                annual.merge(totals)
                week = self._week(start, totals, overrides.get((person.id, start)), today)
                months.setdefault(anchor.strftime("%Y-%m"), _Month(anchor.strftime("%B %Y"))).weeks.append(week)
                if year == today.year and start == this_week:
                    current = week
            start += timedelta(days=7)

        scores = annual.scores()
        kpi = scores.pop("score")
        return NormalWeeklyKpiRow(
            employee=person, current_week=current,
            year_summary=KpiYearSummary(
                **annual.counts(), **scores, kpi_percentage=kpi,
                recommended_hike_percentage=0 if kpi is None else _band(kpi, _HIKE_BANDS, 8),
            ),
            months=[self._month(key, month) for key, month in months.items()],
        )

    @staticmethod
    def _week(start: date, totals: _Totals, manual: float | None, today: date) -> KpiWeek:
        scores = totals.scores()
        calculated = scores.pop("score")
        percentage = manual if manual is not None else calculated
        end = start + timedelta(days=6)
        if start > _week_start(today):
            outcome = "upcoming"
        elif percentage is not None and percentage >= 100:
            outcome = "met"
        elif end >= today:
            outcome = "in_progress"
        else:
            outcome = "no_data" if percentage is None else "missed"
        return KpiWeek(
            week_start=start, week_end=end, **totals.counts(), **scores, rated_tasks=totals.rated_tasks,
            calculated_percentage=calculated, manual_percentage=manual, percentage=percentage, outcome=outcome,
        )

    @staticmethod
    def _month(key: str, month: _Month) -> KpiMonth:
        scored = [w.percentage for w in month.weeks if w.outcome != "upcoming" and w.percentage is not None]
        return KpiMonth(month=key, month_label=month.label, weeks=month.weeks,
                        average_percentage=round(sum(scored) / len(scored), 1) if scored else None)

    def save_override(self, data: WeeklyKpiOverrideInput) -> WeeklyKpiOverrideResponse:
        self._require_admin()
        employee = self._employee(data.employee_id)
        override = self._override(employee.id, data.week_start)
        if override is None:
            override = WeeklyKpiOverride(organization_id=self.org, employee_id=employee.id, week_start=data.week_start)
            self.db.add(override)
        override.percentage = Decimal(str(data.percentage))
        override.updated_by_user_id = self.user.id
        self.db.commit()
        return WeeklyKpiOverrideResponse(
            employee_id=employee.id, week_start=override.week_start, percentage=float(override.percentage))

    def delete_override(self, employee_id: uuid.UUID, week_start: date) -> None:
        self._require_admin()
        override = self._override(self._employee(employee_id).id, week_start)
        if override is not None:
            self.db.delete(override)
            self.db.commit()

    def _override(self, employee_id: uuid.UUID, week_start: date) -> WeeklyKpiOverride | None:
        if week_start.weekday() != 0:
            raise BusinessRuleError("The week start date must be a Monday.")
        return self.db.scalar(select(WeeklyKpiOverride).where(
            WeeklyKpiOverride.organization_id == self.org, WeeklyKpiOverride.employee_id == employee_id,
            WeeklyKpiOverride.week_start == week_start))

    # ---- recurring work: monthly targets --------------------------------------------
    def recurring_targets(self, employee_id: uuid.UUID | None = None) -> list[RecurringKpiGroup]:
        only = self._only_employee() or employee_id
        return self._groups(*([RecurringKpiTarget.employee_id == only] if only else []))

    def create_target(self, data: RecurringKpiTargetCreate) -> RecurringKpiGroup:
        self._require_admin()
        if data.target_month.day != 1:
            raise BusinessRuleError("Choose a calendar month for the target.")
        if data.target_month <= self._today():
            raise BusinessRuleError("Recurring KPI targets can only be created for an upcoming month.")
        employee = self.db.scalar(select(Employee).where(
            Employee.organization_id == self.org, Employee.id == data.employee_id,
            Employee.employment_status == EmploymentStatus.ACTIVE))
        if employee is None:
            raise BusinessRuleError("The selected active employee was not found.")
        target = RecurringKpiTarget(
            organization_id=self.org, employee_id=employee.id, project_name=data.project_name,
            metric_name=data.metric_name, target_month=data.target_month, monthly_target=data.monthly_target,
        )
        try:
            with self.db.begin_nested():
                self.db.add(target)
        except IntegrityError as exc:
            raise ConflictError("A target for this employee, project, KPI metric, and month already exists.") from exc
        self.db.commit()
        return self._group_of(target)

    def update_target(self, target_id: uuid.UUID, data: RecurringKpiTargetUpdate) -> RecurringKpiGroup:
        target = self._target_or_404(target_id)
        if data.is_active is not None:
            target.is_active = data.is_active
        if data.reset_incentive:
            target.incentive_override = None
        elif data.incentive_percentage is not None:
            target.incentive_override = Decimal(str(data.incentive_percentage))
        self.db.commit()
        return self._group_of(target)

    def delete_target(self, target_id: uuid.UUID) -> None:
        self.db.delete(self._target_or_404(target_id))
        self.db.commit()

    def _target_or_404(self, target_id: uuid.UUID) -> RecurringKpiTarget:
        self._require_admin()
        target = self.db.scalar(select(RecurringKpiTarget).where(
            RecurringKpiTarget.organization_id == self.org, RecurringKpiTarget.id == target_id))
        if target is None:
            raise NotFoundError("KPI target not found.")
        return target

    def _group_of(self, target: RecurringKpiTarget) -> RecurringKpiGroup:
        return self._groups(
            RecurringKpiTarget.employee_id == target.employee_id,
            func.lower(RecurringKpiTarget.project_name) == func.lower(target.project_name),
            func.lower(RecurringKpiTarget.metric_name) == func.lower(target.metric_name),
        )[0]

    def _groups(self, *conditions) -> list[RecurringKpiGroup]:
        """One row per employee, project and metric, with its months inside."""
        targets = self.db.scalars(select(RecurringKpiTarget).where(
            RecurringKpiTarget.organization_id == self.org, *conditions,
        ).order_by(RecurringKpiTarget.created_at, RecurringKpiTarget.target_month)).all()
        if not targets:
            return []
        people = self._people({t.employee_id for t in targets})
        approved = self._approved_counts({t.employee_id for t in targets})
        today = self._today()
        grouped: dict[tuple, list[RecurringKpiTarget]] = {}
        for target in targets:
            key = (target.employee_id, target.project_name.lower(), target.metric_name.lower())
            grouped.setdefault(key, []).append(target)

        result = []
        for (employee_id, project, _), items in grouped.items():
            items.sort(key=lambda t: t.target_month)
            months = [self._target_month(t, approved.get((employee_id, project, t.target_month), 0), today) for t in items]
            wanted, done = sum(m.monthly_target for m in months), sum(m.completed_count for m in months)
            active = [m.is_active for m in months]
            result.append(RecurringKpiGroup(
                id=items[0].id, target_ids=[t.id for t in items], project_name=items[0].project_name,
                metric_name=items[0].metric_name, employee=people[employee_id], is_active=all(active),
                target_count=wanted, completed_count=done, months=months,
                score_percentage=min(100.0, round(done / wanted * 100, 1)),
                status="Active" if all(active) else "Mixed" if any(active) else "Paused",
            ))
        return result

    def _approved_counts(self, employee_ids: set[uuid.UUID]) -> dict[tuple[uuid.UUID, str, date], int]:
        month = func.date_trunc("month", Task.generated_for_date).label("month")
        project = func.lower(Task.project_name).label("project")
        rows = self.db.execute(
            select(Task.assigned_to_employee_id, project, month, func.count()).where(
                Task.organization_id == self.org, Task.recurring_source_id.is_not(None),
                Task.status == TaskStatus.COMPLETED, Task.assigned_to_employee_id.in_(employee_ids),
            ).group_by(Task.assigned_to_employee_id, project, month)
        ).all()
        return {(employee_id, name, start.date()): count for employee_id, name, start, count in rows}

    @staticmethod
    def _target_month(target: RecurringKpiTarget, completed: int, today: date) -> RecurringKpiMonth:
        start = target.target_month
        end = start.replace(day=calendar.monthrange(start.year, start.month)[1])
        score = min(100.0, round(completed / target.monthly_target * 100, 1))
        calculated = _band(score, _INCENTIVE_BANDS, 5)
        manual = target.incentive_override
        if start > today:
            outcome = "upcoming"
        elif not target.is_active:
            outcome = "paused"
        elif completed >= target.monthly_target:
            outcome = "met"
        else:
            outcome = "missed" if end < today else "in_progress"
        return RecurringKpiMonth(
            target_id=target.id, month=start.strftime("%Y-%m"), month_label=start.strftime("%B %Y"),
            monthly_target=target.monthly_target, completed_count=completed, score_percentage=score,
            incentive_percentage=float(manual) if manual is not None else calculated,
            calculated_incentive_percentage=calculated, incentive_is_manual=manual is not None,
            is_active=target.is_active, outcome=outcome,
        )
