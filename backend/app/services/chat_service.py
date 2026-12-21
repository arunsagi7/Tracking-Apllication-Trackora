from datetime import timedelta, timezone
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import ForbiddenError, NotFoundError
from app.models.chat_message import ChatMessage
from app.models.enums import UserRole
from app.models.notification import Notification, NotificationEventType
from app.models.room import Room, RoomAllowedMember
from app.models.user import User

_ANNOUNCEMENTS_CHANNEL_NAME = "# announcements"
_ANNOUNCEMENT_POST_ROLES = (
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.TEAM_LEAD,
)
from app.repositories.chat_repository import ChatRepository
from app.repositories.notification_repository import NotificationRepository
from app.schemas.chat import ContactResponse, MessageResponse


def _sender_name(first: str | None, last: str | None, full_name: str | None, email: str) -> str:
    emp_name = f"{first or ''} {last or ''}".strip()
    return emp_name or (full_name or "").strip() or email


class ChatService:
    """Virtual-office chat (Cosmos port). Organization is always the signed-in user's."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.repo = ChatRepository(db)
        self.notify_repo = NotificationRepository(db)

    def _row_to_response(self, row) -> MessageResponse:
        msg, first, last, full_name, email = row
        return MessageResponse(
            id=msg.id, room_id=msg.room_id, sender_user_id=msg.sender_user_id,
            sender_name=_sender_name(first, last, full_name, email), recipient_user_id=msg.recipient_user_id,
            text=msg.text, is_direct=msg.is_direct, created_at=msg.created_at, read_at=msg.read_at,
        )

    def _room_or_404(self, room_id: uuid.UUID) -> Room:
        room = self.db.scalar(
            select(Room).where(Room.organization_id == self.organization_id, Room.id == room_id)
        )
        if room is None:
            raise NotFoundError("Room not found")
        if room.is_restricted and room.created_by_user_id != self.user.id:
            allowed = self.db.scalar(
                select(RoomAllowedMember.id).where(
                    RoomAllowedMember.organization_id == self.organization_id,
                    RoomAllowedMember.room_id == room.id,
                    RoomAllowedMember.user_id == self.user.id,
                )
            )
            if allowed is None:
                raise ForbiddenError("Ask the room creator for permission before accessing this meeting room chat")
        return room

    def list_room_messages(self, room_id: uuid.UUID) -> list[MessageResponse]:
        self._room_or_404(room_id)
        return [self._row_to_response(r) for r in self.repo.room_messages(self.organization_id, room_id)]

    def send_room_message(self, room_id: uuid.UUID, text: str) -> MessageResponse:
        room = self._room_or_404(room_id)
        if (
            room.name.strip().lower() == _ANNOUNCEMENTS_CHANNEL_NAME
            and self.user.role not in _ANNOUNCEMENT_POST_ROLES
        ):
            raise ForbiddenError("Only Admins, Managers, and Team Leads can post in # announcements")
        msg = self.repo.add(ChatMessage(
            organization_id=self.organization_id, sender_user_id=self.user.id,
            room_id=room_id, text=text, is_direct=False,
        ))
        self.db.commit()
        rows = self.repo.room_messages(self.organization_id, room_id)
        for r in rows:
            if r[0].id == msg.id:
                return self._row_to_response(r)
        return self._row_to_response((msg, None, None, self.user.full_name, self.user.email))

    def _resolve_contact(self, user_id: uuid.UUID) -> User:
        other = self.db.scalar(
            select(User).where(User.organization_id == self.organization_id, User.id == user_id)
        )
        if other is None:
            raise NotFoundError("User not found")
        return other

    def list_direct_messages(self, user_id: uuid.UUID) -> list[MessageResponse]:
        self._resolve_contact(user_id)
        marked = self.repo.mark_direct_messages_read(
            self.organization_id,
            sender_user_id=user_id,
            recipient_user_id=self.user.id,
            read_at=clock.utcnow(),
        )
        if marked:
            self.db.commit()
        return [self._row_to_response(r) for r in self.repo.direct_messages(self.organization_id, self.user.id, user_id)]

    def _own_display_name(self) -> str:
        return _sender_name(
            self.user.employee.first_name if self.user.employee else None,
            self.user.employee.last_name if self.user.employee else None,
            self.user.full_name,
            self.user.email,
        )

    def send_direct_message(self, user_id: uuid.UUID, text: str) -> MessageResponse:
        self._resolve_contact(user_id)
        msg = self.repo.add(ChatMessage(
            organization_id=self.organization_id, sender_user_id=self.user.id,
            recipient_user_id=user_id, text=text, is_direct=True,
        ))
        # Notify the recipient so a new message surfaces even when their chat is closed.
        if user_id != self.user.id:
            preview = text if len(text) <= 80 else text[:77] + "..."
            self.notify_repo.create(Notification(
                organization_id=self.organization_id,
                recipient_user_id=user_id,
                sender_name=self._own_display_name(),
                title="New message",
                message=preview,
                event_type=NotificationEventType.COMMENT,
                action_url="/me/rooms",
            ))
        self.db.commit()
        return self._row_to_response((
            msg,
            self.user.employee.first_name if self.user.employee else None,
            self.user.employee.last_name if self.user.employee else None,
            self.user.full_name,
            self.user.email,
        ))

    def contacts(self) -> list[ContactResponse]:
        guest_active_since = clock.utcnow() - timedelta(seconds=90)
        unread_counts = self.repo.unread_direct_counts(self.organization_id, self.user.id)
        latest_times = self.repo.latest_direct_timestamps(self.organization_id, self.user.id)
        out: list[ContactResponse] = []
        for uid, first, last, full_name, email, role, dept_name in self.repo.contacts(
            self.organization_id, self.user.id, guest_active_since=guest_active_since
        ):
            out.append(
                ContactResponse(
                    user_id=uid,
                    name=_sender_name(first, last, full_name, email),
                    email=email,
                    role=role,
                    department_name=dept_name,
                    unread_count=unread_counts.get(uid, 0),
                    last_message_at=latest_times.get(uid),
                )
            )

        def _sort_key(c: ContactResponse) -> tuple[int, float, str]:
            ts = c.last_message_at
            if ts is None:
                return (1, 0.0, c.name.lower())
            aware = ts if ts.tzinfo is not None else ts.replace(tzinfo=timezone.utc)
            return (0, -aware.timestamp(), c.name.lower())

        out.sort(key=_sort_key)
        return out
