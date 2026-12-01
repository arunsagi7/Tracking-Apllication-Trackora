import uuid
from datetime import date

from sqlalchemy import false, func, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import UserRole
from app.models.task import Task, TaskPriority, TaskStatus
from app.models.user import User
from app.schemas.task import (
    AdminReport,
    AdminReportSummary,
    MyReport,
    MyReportSummary,
    ReportDepartmentStat,
    ReportEmployeeStat,
    ReportQualityCount,
    ReportStatusCount,
)
from app.services.access_policy import manager_department_id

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

        return AdminReport(
            summary=AdminReportSummary(
                total_tasks=total, completed=completed, completion_rate=_rate(completed, total),
                overdue=overdue, total_hours=self._hours(*conds), avg_rating=self._avg_rating(*conds),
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
            ),
            by_status=self._by_status(*conds),
            by_quality=by_quality,
        )
