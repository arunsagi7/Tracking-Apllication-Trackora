import re
import uuid
from collections.abc import Sequence

from sqlalchemy import Row, select
from sqlalchemy.orm import Session, aliased

from app.models.department import Department
from app.models.employee import Employee
from app.models.task import Task, TaskStatus
from app.models.user import User
from app.repositories.pagination import count_rows

_Assigner = aliased(User)


class TaskRepository:
    """Every query is filtered by organization_id (tenant isolation)."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def add(self, task: Task) -> Task:
        self.db.add(task)
        self.db.flush()
        return task

    def get(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> Task | None:
        return self.db.scalar(
            select(Task).where(Task.organization_id == organization_id, Task.id == task_id)
        )

    def get_row(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> Row | None:
        return self.db.execute(
            self._rows_query(organization_id).where(Task.id == task_id)
        ).first()

    def _rows_query(self, organization_id: uuid.UUID):
        # One query carries assignee name/code, department name and assigner email (no N+1 per row).
        return (
            select(
                Task,
                Employee.first_name,
                Employee.last_name,
                Employee.employee_code,
                Department.name,
                _Assigner.email,
            )
            .join(Employee, Task.assigned_to_employee_id == Employee.id)
            .outerjoin(Department, Task.department_id == Department.id)
            .outerjoin(_Assigner, Task.assigned_by_user_id == _Assigner.id)
            .where(Task.organization_id == organization_id)
        )

    def list(
        self,
        organization_id: uuid.UUID,
        *,
        assigned_to_employee_id: uuid.UUID | None = None,
        department_id: uuid.UUID | None = None,
        statuses: Sequence[TaskStatus] | None = None,
        offset: int = 0,
        limit: int = 20,
    ) -> tuple[list[Row], int]:
        stmt = self._rows_query(organization_id)
        if assigned_to_employee_id is not None:
            stmt = stmt.where(Task.assigned_to_employee_id == assigned_to_employee_id)
        if department_id is not None:
            stmt = stmt.where(Employee.department_id == department_id)
        if statuses:
            stmt = stmt.where(Task.status.in_(list(statuses)))
        total = count_rows(self.db, stmt)
        rows = self.db.execute(
            stmt.order_by(Task.assigned_date.desc(), Task.created_at.desc()).offset(offset).limit(limit)
        ).all()
        return list(rows), total

    def list_project(
        self,
        organization_id: uuid.UUID,
        *,
        department_id: uuid.UUID | None,
        project_name: str,
        statuses: Sequence[TaskStatus] | None = None,
        offset: int = 0,
        limit: int = 200,
    ) -> "tuple[list[Row], int]":
        """Tasks of one department+project (board view). ``department_id`` None targets the
        "No department" bucket (Task.department_id IS NULL); the department is the task's own
        snapshot, matching how the overview groups. Always organization-scoped."""
        stmt = self._rows_query(organization_id)
        if department_id is None:
            stmt = stmt.where(Task.department_id.is_(None))
        else:
            stmt = stmt.where(Task.department_id == department_id)
        stmt = stmt.where(Task.project_name == (project_name or ""))
        if statuses:
            stmt = stmt.where(Task.status.in_(list(statuses)))
        total = count_rows(self.db, stmt)
        rows = self.db.execute(
            stmt.order_by(Task.assigned_date.desc(), Task.created_at.desc()).offset(offset).limit(limit)
        ).all()
        return list(rows), total

    def list_department(
        self,
        organization_id: uuid.UUID,
        *,
        department_id: uuid.UUID | None,
        statuses: Sequence[TaskStatus] | None = None,
        offset: int = 0,
        limit: int = 200,
    ) -> "tuple[list[Row], int]":
        """All of one department's tasks (across projects) for the Trello projects-as-columns
        view. ``department_id`` None targets the "No department" bucket. Organization-scoped."""
        stmt = self._rows_query(organization_id)
        stmt = stmt.where(Task.department_id.is_(None) if department_id is None else Task.department_id == department_id)
        if statuses:
            stmt = stmt.where(Task.status.in_(list(statuses)))
        total = count_rows(self.db, stmt)
        rows = self.db.execute(
            stmt.order_by(Task.assigned_date.desc(), Task.created_at.desc()).offset(offset).limit(limit)
        ).all()
        return list(rows), total

    # ---- code generation (per organization) ---------------------------------------
    def _next_number(self, organization_id: uuid.UUID, column, prefix: str) -> int:
        codes = self.db.scalars(
            select(column).where(Task.organization_id == organization_id, column.like(f"{prefix}-%"))
        ).all()
        highest = 0
        pattern = re.compile(rf"^{re.escape(prefix)}-(\d+)$")
        for code in codes:
            if code and (m := pattern.match(code)):
                highest = max(highest, int(m.group(1)))
        return highest + 1

    def next_task_code(self, organization_id: uuid.UUID) -> str:
        return f"TASK-{self._next_number(organization_id, Task.task_code, 'TASK')}"

    def next_sub_task_code(self, organization_id: uuid.UUID, prefix: str) -> str:
        return f"{prefix}-{self._next_number(organization_id, Task.sub_task_code, prefix)}"
