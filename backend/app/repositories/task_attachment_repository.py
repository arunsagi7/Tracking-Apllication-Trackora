import uuid
from collections import defaultdict
from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from app.models.task_attachment import TaskAttachment


class TaskAttachmentRepository:
    """Task attachments, always scoped by organization_id. `data` stays deferred unless asked for."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def add(self, attachment: TaskAttachment) -> TaskAttachment:
        self.db.add(attachment)
        self.db.flush()
        return attachment

    def get(self, organization_id: uuid.UUID, attachment_id: uuid.UUID) -> TaskAttachment | None:
        return self.db.scalar(
            select(TaskAttachment).where(
                TaskAttachment.organization_id == organization_id,
                TaskAttachment.id == attachment_id,
            )
        )

    def get_with_data(self, organization_id: uuid.UUID, attachment_id: uuid.UUID) -> TaskAttachment | None:
        return self.db.scalar(
            select(TaskAttachment)
            .options(undefer(TaskAttachment.data))
            .where(
                TaskAttachment.organization_id == organization_id,
                TaskAttachment.id == attachment_id,
            )
        )

    def has_submission_files(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> bool:
        """Files added when the task was created are instructions, not submitted work."""
        return self.db.scalar(
            select(TaskAttachment.id)
            .where(TaskAttachment.organization_id == organization_id, TaskAttachment.task_id == task_id,
                   TaskAttachment.is_creation_attachment.is_(False))
            .limit(1)
        ) is not None

    def list_for_task(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> list[TaskAttachment]:
        return list(
            self.db.scalars(
                select(TaskAttachment)
                .where(TaskAttachment.organization_id == organization_id, TaskAttachment.task_id == task_id)
                .order_by(TaskAttachment.created_at)
            )
        )

    def list_for_tasks(
        self, organization_id: uuid.UUID, task_ids: Sequence[uuid.UUID]
    ) -> dict[uuid.UUID, list[TaskAttachment]]:
        if not task_ids:
            return {}
        rows = self.db.scalars(
            select(TaskAttachment)
            .where(TaskAttachment.organization_id == organization_id, TaskAttachment.task_id.in_(list(task_ids)))
            .order_by(TaskAttachment.created_at)
        ).all()
        grouped: dict[uuid.UUID, list[TaskAttachment]] = defaultdict(list)
        for att in rows:
            grouped[att.task_id].append(att)
        return dict(grouped)

    def delete(self, attachment: TaskAttachment) -> None:
        self.db.delete(attachment)
