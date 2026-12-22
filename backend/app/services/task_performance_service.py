"""KPI report (HRMS Performance_Report): closed months, this month so far, and a 100-point annual score.

Only months that have ended count toward the score. Capacity (50 points) compares hours done with the
company work schedule; quality (50 points) is the average review rating out of 5. A person's shares of
shared tasks count like their other tasks.
"""

import calendar
import uuid
from dataclasses import dataclass
from datetime import date, datetime, time

from sqlalchemy import func, select

from app.core.exceptions import BusinessRuleError, NotFoundError
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.task import Task, TaskStatus
from app.models.task_assignment import TaskAssignment
from app.models.task_timer import TimerSession
from app.models.user import User
from app.schemas.task import (
    AnnualPerformance,
    PerformanceCurrentMonth,
    PerformanceEmployee,
    PerformanceMonth,
    PerformancePieSlice,
    PerformanceReport,
    PerformanceSummary,
)
from app.services.task_report_service import TaskReportService
from app.services.task_work_schedule import scheduled_workdays

_ADMIN_ROLES = (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER)

# (share of the target, label, code), best first.
_TARGET_BANDS = (
    (1.0, "Fully Met", "fully_met"),
    (0.8, "Partially Met", "partially_met"),
    (0.5, "Below Average", "below_average"),
    (0.0, "Not Met", "not_met"),
)
# (minimum score, name, code, color, summary), best first.
_SCORE_BANDS = (
    (90, "Band A+ (Outstanding)", "band_a_plus", "#16a34a",
     "Exceeded work capacity expectations with top-tier task quality."),
    (80, "Band A (Exceeds Expectations)", "band_a", "#2563eb",
     "Consistently met capacity target with high quality ratings."),
    (70, "Band B (Meets Expectations)", "band_b", "#0284c7", "Met standard workload and quality benchmarks."),
    (60, "Band C (Needs Improvement)", "band_c", "#d97706", "Below capacity target or frequent rework required."),
    (0, "Band D (Unsatisfactory / PIP)", "band_d", "#dc2626",
     "Failed to meet minimum acceptable capacity and quality thresholds."),
)


@dataclass(frozen=True)
class _Work:
    """One task, or one person's share of a shared task. Times are local to the organization."""

    status: TaskStatus
    assigned_date: date | None
    due_date: date | None
    due_time: time | None
    submitted: datetime | None
    completed_on: date | None
    allotted: float
    taken: float
    rating: int | None
    reworks: int

    @property
    def hours(self) -> float:
        return self.taken if self.taken > 0 else self.allotted

    @property
    def on_time(self) -> bool:
        if self.due_date is None or self.submitted is None or self.submitted.date() < self.due_date:
            return True
        return self.submitted.date() == self.due_date and (
            self.due_time is None or self.submitted.time() <= self.due_time)


@dataclass(frozen=True)
class _Period:
    assigned: list[_Work]
    completed: list[_Work]
    working_hours: float

    @property
    def assigned_hours(self) -> float:
        return round(sum(w.allotted for w in self.assigned), 1)

    @property
    def completed_hours(self) -> float:
        return round(sum(w.hours for w in self.completed), 1)

    @property
    def reworks(self) -> int:
        return sum(w.reworks for w in self.completed)

    def rating(self, digits: int) -> float | None:
        return _average([w.rating for w in self.completed if w.rating is not None], digits)


def _average(values: list, digits: int) -> float | None:
    return round(sum(values) / len(values), digits) if values else None


class TaskPerformanceService(TaskReportService):
    def report_performance(self, *, year: int | None = None, employee_id: uuid.UUID | None = None) -> PerformanceReport:
        is_admin = self.user.role in _ADMIN_ROLES
        employees = self._employees() if is_admin else []
        target = self._target(employees, employee_id)
        today = self._today()
        year = year or today.year
        work = self._work(target)
        sessions = self._session_hours(target, year, today)

        def period(start: date, end: date) -> _Period:
            return _Period(
                assigned=[w for w in work if w.assigned_date and start <= w.assigned_date <= end
                          and w.status != TaskStatus.CANCELLED],
                completed=[w for w in work if w.completed_on and start <= w.completed_on <= end],
                working_hours=round(sum(h for day, h in sessions.items() if start <= day <= end), 1),
            )

        months = []
        for month in range(1, 13):
            start = date(year, month, 1)
            end = date(year, month, calendar.monthrange(year, month)[1])
            if end < today:
                months.append(self._closed_month(start, period(start, end)))
        summary = self._summary(months)
        return PerformanceReport(
            year=year, available_years=[today.year - i for i in range(4)], is_admin=is_admin,
            target_employee=self._person(target), employees=[self._person(e) for e in employees],
            closed_months=months, current_month=self._current_month(today, period(today.replace(day=1), today)),
            summary=summary, annual_performance=self._annual(year, months, summary),
        )

    # ---- who ------------------------------------------------------------------------
    def _employees(self) -> list[Employee]:
        return list(self.db.scalars(select(Employee).where(
            Employee.organization_id == self.org, Employee.employment_status == EmploymentStatus.ACTIVE,
        ).order_by(Employee.first_name, Employee.last_name)))

    def _target(self, employees: list[Employee], employee_id: uuid.UUID | None) -> Employee:
        """Admins may open anyone (the first person by default); everyone else only sees themselves."""
        own = self.user.employee
        choices = employees or ([own] if own else [])
        if not choices:
            raise BusinessRuleError("This account has no employee profile, so it has no performance report")
        target = next((e for e in choices if employee_id is None or e.id == employee_id), None)
        if target is None:
            raise NotFoundError("Employee not found")
        return target

    def _person(self, employee: Employee) -> PerformanceEmployee:
        user = self.db.get(User, employee.user_id) if employee.user_id else None
        return PerformanceEmployee(
            id=employee.id, name=f"{employee.first_name} {employee.last_name or ''}".strip(),
            role=user.role if user else None,
            department=employee.department.name if employee.department else "",
            employee_code=employee.employee_code or "",
        )

    # ---- what they did --------------------------------------------------------------
    def _work(self, employee: Employee) -> list[_Work]:
        tz = self._rules().tz
        rows = [(task, task) for task in self.db.scalars(select(Task).where(
            Task.organization_id == self.org, Task.assigned_to_employee_id == employee.id))]
        rows += [(task, share) for share, task in self.db.execute(
            select(TaskAssignment, Task).join(Task, Task.id == TaskAssignment.task_id).where(
                TaskAssignment.organization_id == self.org, TaskAssignment.employee_id == employee.id))]
        result = []
        for task, mine in rows:
            status = TaskStatus.CANCELLED if task.status == TaskStatus.CANCELLED else mine.status
            submitted = mine.submitted_date.astimezone(tz) if mine.submitted_date else None
            reviewed = mine.reviewed_date.astimezone(tz) if mine.reviewed_date else None
            finished = reviewed or submitted
            result.append(_Work(
                status=status, assigned_date=task.assigned_date, due_date=task.due_date, due_time=task.due_time,
                submitted=submitted,
                completed_on=(finished.date() if finished else task.assigned_date)
                if status == TaskStatus.COMPLETED else None,
                allotted=float(mine.allotted_time or 0), taken=float(mine.total_time_taken or 0),
                rating=mine.rating, reworks=mine.rework_count or 0,
            ))
        return result

    def _session_hours(self, employee: Employee, year: int, today: date) -> dict[date, float]:
        """Hours on the task timer per local day, for the requested year and the current one."""
        day = func.date(func.timezone(self._rules().timezone_name, TimerSession.start_time)).label("day")
        days = (
            select(day, TimerSession.duration_seconds)
            .where(TimerSession.organization_id == self.org, TimerSession.employee_id == employee.id)
            .subquery()
        )
        rows = self.db.execute(
            select(days.c.day, func.sum(days.c.duration_seconds))
            .where(func.extract("year", days.c.day).in_((year, today.year)))
            .group_by(days.c.day)
        ).all()
        return {d: (seconds or 0) / 3600 for d, seconds in rows}

    # ---- results --------------------------------------------------------------------
    def _closed_month(self, start: date, period: _Period) -> PerformanceMonth:
        working_days = scheduled_workdays(start.year, start.month, self.schedule.working_days)
        target = round(self.schedule.daily_target_hours * working_days, 1)
        effective = max(period.completed_hours, period.working_hours)
        _, label, code = next(band for band in _TARGET_BANDS if effective >= target * band[0])
        on_time = sum(w.on_time for w in period.completed)
        return PerformanceMonth(
            month_num=start.month, month_name=start.strftime("%b %Y"), full_month_name=start.strftime("%B %Y"),
            target_hours=target, working_days=working_days,
            assigned_hours=period.assigned_hours, completed_hours=period.completed_hours,
            working_hours=period.working_hours, effective_hours=effective,
            avg_rating=period.rating(1), rework_count=period.reworks,
            on_time_pct=round(on_time / len(period.completed) * 100, 1) if period.completed else None,
            target_met_status=label, target_met_code=code,
            completed_tasks_count=len(period.completed), assigned_tasks_count=len(period.assigned),
        )

    def _current_month(self, today: date, period: _Period) -> PerformanceCurrentMonth:
        elapsed = sum(today.replace(day=d).weekday() in self.schedule.working_days for d in range(1, today.day + 1))
        return PerformanceCurrentMonth(
            month_label=today.strftime("%B %Y"), as_of_date=today, working_days_elapsed=elapsed,
            target_hours_to_date=round(self.schedule.daily_target_hours * elapsed, 1),
            assigned_tasks_count=len(period.assigned), completed_tasks_count=len(period.completed),
            incomplete_tasks_count=sum(w.status != TaskStatus.COMPLETED for w in period.assigned),
            assigned_hours=period.assigned_hours, completed_hours=period.completed_hours,
            working_hours=period.working_hours, avg_rating=period.rating(2), rework_count=period.reworks,
        )

    def _summary(self, months: list[PerformanceMonth]) -> PerformanceSummary:
        count = len(months)
        codes = [m.target_met_code for m in months]
        met = codes.count("fully_met") + codes.count("partially_met")
        consistency = round(met / count * 100, 1) if count else 0.0
        target = round(sum(m.target_hours for m in months), 1)
        return PerformanceSummary(
            daily_target_hours=self.schedule.daily_target_hours, working_day_indices=self.schedule.working_days,
            shift_start=self.schedule.shift_start, shift_end=self.schedule.shift_end,
            target_hours_per_month=round(target / count, 1) if count else 0.0,
            total_closed_months=count, total_target_hours=target,
            total_assigned_hours=round(sum(m.assigned_hours for m in months), 1),
            total_completed_hours=round(sum(m.effective_hours for m in months), 1),
            fully_met_count=codes.count("fully_met"), partially_met_count=codes.count("partially_met"),
            below_avg_count=codes.count("below_average"), not_met_count=codes.count("not_met"),
            met_target_months=met, consistency_percentage=consistency,
            consistency_text=(f"{met} out of {count} months target met ({consistency}% Consistency)" if count
                              else "No closed months evaluated yet"),
            overall_avg_rating=_average([m.avg_rating for m in months if m.avg_rating is not None], 2),
            overall_on_time_pct=_average([m.on_time_pct for m in months if m.on_time_pct is not None], 1),
            total_reworks=sum(m.rework_count for m in months),
        )

    @staticmethod
    def _annual(year: int, months: list[PerformanceMonth], summary: PerformanceSummary) -> AnnualPerformance:
        target, done, rating = summary.total_target_hours, summary.total_completed_hours, summary.overall_avg_rating
        capacity = min(1.0, done / target) if target > 0 else 0.0
        quality = min(1.0, rating / 5) if rating is not None else 0.0
        capacity_score, quality_score = round(capacity * 50, 2), round(quality * 50, 2)
        score = round(capacity_score + quality_score, 2)
        gap = round(max(0.0, 100 - score), 2)
        _, name, code, color, text = next(band for band in _SCORE_BANDS if score >= band[0])
        return AnnualPerformance(
            evaluated_year=year, evaluated_months_count=len(months),
            evaluated_period_label=f"Jan {year} - {months[-1].month_name}" if months else f"Year {year}",
            presented_target_hours=target, total_completed_hours=done,
            capacity_percentage=round(capacity * 100, 1), capacity_score=capacity_score,
            overall_avg_rating=rating, quality_percentage=round(quality * 100, 1), quality_score=quality_score,
            final_score=score, score_gap=gap, band_name=name, band_code=code, band_color=color,
            assessment_summary=text, total_reworks=summary.total_reworks,
            overall_on_time_pct=summary.overall_on_time_pct,
            score_pie_data=[
                PerformancePieSlice(name="Capacity Score (50%)", value=capacity_score, color="#3b82f6"),
                PerformancePieSlice(name="Quality Score (50%)", value=quality_score, color="#10b981"),
                PerformancePieSlice(name="Gap / Deficit", value=gap, color="#cbd5e1"),
            ],
            target_met_pie_data=[
                PerformancePieSlice(name="Fully Met", value=summary.fully_met_count, color="#10b981"),
                PerformancePieSlice(name="Partially Met", value=summary.partially_met_count, color="#3b82f6"),
                PerformancePieSlice(name="Below Average", value=summary.below_avg_count, color="#f59e0b"),
                PerformancePieSlice(name="Not Met", value=summary.not_met_count, color="#ef4444"),
            ],
        )
