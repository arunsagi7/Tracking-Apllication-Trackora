import uuid

from sqlalchemy.orm import Session

from app.core.exceptions import NotFoundError
from app.models.user import User
from app.repositories.notification_repository import NotificationRepository
from app.schemas.notification import NotificationResponse, UnreadCount


class NotificationService:
    """A user's own notifications."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.org = user.organization_id
        self.repo = NotificationRepository(db)

    def list(self, unread_only: bool = False, limit: int = 40) -> list[NotificationResponse]:
        rows = self.repo.list(self.org, self.user.id, unread_only=unread_only, limit=limit)
        return [NotificationResponse.model_validate(n) for n in rows]

    def unread_count(self) -> UnreadCount:
        return UnreadCount(unread_count=self.repo.unread_count(self.org, self.user.id))

    def mark_read(self, notification_id: uuid.UUID) -> None:
        notification = self.repo.get(self.org, self.user.id, notification_id)
        if notification is None:
            raise NotFoundError("Notification not found")
        notification.is_read = True
        self.db.commit()

    def mark_all_read(self) -> None:
        self.repo.mark_all_read(self.org, self.user.id)
        self.db.commit()
