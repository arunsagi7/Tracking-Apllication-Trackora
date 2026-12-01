import uuid

from sqlalchemy import Row, select
from sqlalchemy.orm import Session

from app.models.task_activity import TaskActivityAction, TaskActivityLog
from app.models.user import User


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
