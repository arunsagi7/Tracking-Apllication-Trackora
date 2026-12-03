import uuid
from datetime import datetime

from pydantic import BaseModel

from app.models.notification import NotificationEventType
from app.schemas.common import ORMModel


class NotificationResponse(ORMModel):
    id: uuid.UUID
    sender_name: str
    title: str
    message: str
    event_type: NotificationEventType
    action_url: str
    is_read: bool
    created_at: datetime


class UnreadCount(BaseModel):
    unread_count: int
