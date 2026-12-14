import uuid
from collections.abc import Sequence

from datetime import date

from sqlalchemy import Row, String, func, or_, select
from sqlalchemy.orm import Session

from app.models.task_activity import TaskActivityAction, TaskActivityLog
from app.models.task import Task
from app.models.user import User
from app.repositories.pagination import count_rows


class TaskActivityRepository:
    """Audit entries for tasks, scoped by organization_id."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def add(self, entry: TaskActivityLog) -> None:
        self.db.add(entry)

    def list_comments(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> list[Row]:
        stmt = (
            select(TaskActivityLog, User.email)
            .outerjoin(User, TaskActivityLog.actor_user_id == User.id)
            .where(
                TaskActivityLog.organization_id == organization_id,
                TaskActivityLog.task_id == task_id,
                TaskActivityLog.action == TaskActivityAction.COMMENT,
            )
            .order_by(TaskActivityLog.created_at.asc())
        )
        return list(self.db.execute(stmt).all())

    def list_for_task(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> list[Row]:
        stmt = (
            select(TaskActivityLog, User.email)
            .outerjoin(User, TaskActivityLog.actor_user_id == User.id)
            .where(TaskActivityLog.organization_id == organization_id, TaskActivityLog.task_id == task_id)
            .order_by(TaskActivityLog.created_at.desc())
        )
        return list(self.db.execute(stmt).all())

    def list_for_employee(
        self,
        organization_id: uuid.UUID,
        user_id: uuid.UUID,
        employee_id: uuid.UUID,
        *,
        offset: int,
        limit: int,
        action: TaskActivityAction | None = None,
        search: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
    ) -> tuple[list[Row], int]:
        """Activity on work assigned to, created by, or assigned by this employee."""
        stmt = (
            select(TaskActivityLog, Task, User.email, User.full_name, User.role)
            .join(Task, TaskActivityLog.task_id == Task.id)
            .outerjoin(User, TaskActivityLog.actor_user_id == User.id)
            .where(
                TaskActivityLog.organization_id == organization_id,
                or_(
                    Task.assigned_to_employee_id == employee_id,
                    Task.created_by_user_id == user_id,
                    Task.assigned_by_user_id == user_id,
                ),
            )
        )
        if action is not None:
            stmt = stmt.where(TaskActivityLog.action == action)
        if search:
            pattern = f"%{search.strip()}%"
            stmt = stmt.where(or_(
                Task.task_code.ilike(pattern),
                Task.sub_task_code.ilike(pattern),
                Task.task_name.ilike(pattern),
                TaskActivityLog.note.ilike(pattern),
                TaskActivityLog.action.cast(String).ilike(pattern),
            ))
        if date_from is not None:
            stmt = stmt.where(func.date(TaskActivityLog.created_at) >= date_from)
        if date_to is not None:
            stmt = stmt.where(func.date(TaskActivityLog.created_at) <= date_to)
        total = count_rows(self.db, stmt)
        rows = self.db.execute(
            stmt.order_by(TaskActivityLog.created_at.desc(), TaskActivityLog.id.desc())
            .offset(offset).limit(limit)
        ).all()
        return list(rows), total

    def list_for_scope(
        self,
        organization_id: uuid.UUID,
        task_conditions: Sequence,
        *,
        offset: int,
        limit: int,
        action: TaskActivityAction | None = None,
        search: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        actor_user_id: uuid.UUID | None = None,
    ) -> tuple[list[Row], int]:
        """List task audit entries for an already-authorized task scope."""
        stmt = (
            select(TaskActivityLog, Task, User.email, User.full_name, User.role)
            .join(Task, TaskActivityLog.task_id == Task.id)
            .outerjoin(User, TaskActivityLog.actor_user_id == User.id)
            .where(TaskActivityLog.organization_id == organization_id, *task_conditions)
        )
        if action is not None:
            stmt = stmt.where(TaskActivityLog.action == action)
        if search:
            pattern = f"%{search.strip()}%"
            stmt = stmt.where(or_(
                Task.task_code.ilike(pattern),
                Task.sub_task_code.ilike(pattern),
                Task.task_name.ilike(pattern),
                TaskActivityLog.note.ilike(pattern),
                TaskActivityLog.action.cast(String).ilike(pattern),
            ))
        if date_from is not None:
            stmt = stmt.where(func.date(TaskActivityLog.created_at) >= date_from)
        if date_to is not None:
            stmt = stmt.where(func.date(TaskActivityLog.created_at) <= date_to)
        if actor_user_id is not None:
            stmt = stmt.where(TaskActivityLog.actor_user_id == actor_user_id)
        total = count_rows(self.db, stmt)
        rows = self.db.execute(
            stmt.order_by(TaskActivityLog.created_at.desc(), TaskActivityLog.id.desc())
            .offset(offset).limit(limit)
        ).all()
        return list(rows), total
