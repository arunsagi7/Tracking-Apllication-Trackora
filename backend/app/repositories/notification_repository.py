import uuid

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.models.notification import Notification


class NotificationRepository:
    """Notifications, scoped to one recipient within one organization."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def create(self, notification: Notification) -> None:
        self.db.add(notification)

    def list(
        self, organization_id: uuid.UUID, user_id: uuid.UUID, *, unread_only: bool = False, limit: int = 40
    ) -> list[Notification]:
        stmt = select(Notification).where(
            Notification.organization_id == organization_id, Notification.recipient_user_id == user_id
        )
        if unread_only:
            stmt = stmt.where(Notification.is_read.is_(False))
        return list(self.db.scalars(stmt.order_by(Notification.created_at.desc()).limit(limit)))

    def unread_count(self, organization_id: uuid.UUID, user_id: uuid.UUID) -> int:
        return self.db.scalar(
            select(func.count()).select_from(Notification).where(
                Notification.organization_id == organization_id,
                Notification.recipient_user_id == user_id,
                Notification.is_read.is_(False),
            )
        ) or 0

    def get(self, organization_id: uuid.UUID, user_id: uuid.UUID, notification_id: uuid.UUID) -> Notification | None:
        return self.db.scalar(
            select(Notification).where(
                Notification.organization_id == organization_id,
                Notification.recipient_user_id == user_id,
                Notification.id == notification_id,
            )
        )

    def mark_all_read(self, organization_id: uuid.UUID, user_id: uuid.UUID) -> None:
        self.db.execute(
            update(Notification)
            .where(
                Notification.organization_id == organization_id,
                Notification.recipient_user_id == user_id,
                Notification.is_read.is_(False),
            )
            .values(is_read=True)
        )
