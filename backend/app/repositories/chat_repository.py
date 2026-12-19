from datetime import datetime
import uuid

from sqlalchemy import Row, and_, or_, select
from sqlalchemy.orm import Session

from app.models.chat_message import ChatMessage
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import UserRole
from app.models.presence import Presence, PresenceStatus
from app.models.user import User


class ChatRepository:
    """Every query is scoped to one organization (tenant isolation)."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def add(self, message: ChatMessage) -> ChatMessage:
        self.db.add(message)
        self.db.flush()
        return message

    def _with_sender(self):
        # Carry the sender's name (employee full name, admin full_name, else email) without an N+1 per row.
        return (
            select(ChatMessage, Employee.first_name, Employee.last_name, User.full_name, User.email)
            .join(User, ChatMessage.sender_user_id == User.id)
            .outerjoin(Employee, User.id == Employee.user_id)
        )

    def room_messages(self, organization_id: uuid.UUID, room_id: uuid.UUID, limit: int = 200) -> list[Row]:
        stmt = (
            self._with_sender()
            .where(
                ChatMessage.organization_id == organization_id,
                ChatMessage.room_id == room_id,
                ChatMessage.is_direct.is_(False),
            )
            .order_by(ChatMessage.created_at)
            .limit(limit)
        )
        return list(self.db.execute(stmt).all())

    def direct_messages(
        self, organization_id: uuid.UUID, me: uuid.UUID, other: uuid.UUID, limit: int = 200
    ) -> list[Row]:
        stmt = (
            self._with_sender()
            .where(
                ChatMessage.organization_id == organization_id,
                ChatMessage.is_direct.is_(True),
                or_(
                    and_(ChatMessage.sender_user_id == me, ChatMessage.recipient_user_id == other),
                    and_(ChatMessage.sender_user_id == other, ChatMessage.recipient_user_id == me),
                ),
            )
            .order_by(ChatMessage.created_at)
            .limit(limit)
        )
        return list(self.db.execute(stmt).all())

    def contacts(
        self,
        organization_id: uuid.UUID,
        me: uuid.UUID,
        guest_active_since: datetime | None = None,
    ) -> list[Row]:
        guest_filter = (
            and_(
                Presence.id.is_not(None),
                Presence.status != PresenceStatus.OFFLINE,
                Presence.updated_at >= guest_active_since,
            )
            if guest_active_since is not None
            else and_(
                Presence.id.is_not(None),
                Presence.status != PresenceStatus.OFFLINE,
            )
        )
        stmt = (
            select(
                User.id,
                Employee.first_name,
                Employee.last_name,
                User.full_name,
                User.email,
                User.role,
                Department.name,
            )
            .outerjoin(Employee, User.id == Employee.user_id)
            .outerjoin(Department, Employee.department_id == Department.id)
            .outerjoin(Presence, User.id == Presence.user_id)
            .where(
                User.organization_id == organization_id,
                User.id != me,
                User.is_active.is_(True),
                or_(User.role != UserRole.GUEST, guest_filter),
            )
            .order_by(Employee.first_name, User.full_name, User.email)
        )
        return list(self.db.execute(stmt).all())
