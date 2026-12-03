import uuid
from collections.abc import Sequence

from sqlalchemy.orm import Session

from app.core.exceptions import BusinessRuleError, ForbiddenError, NotFoundError
from app.integrations import livekit
from app.models.enums import UserRole
from app.models.room import Room, RoomType
from app.models.user import User
from app.repositories.room_repository import RoomRepository
from app.schemas.room import RoomCreate, RoomResponse, RoomTokenResponse, RoomUpdate

_MANAGEMENT = (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER)
_TOKEN_TTL_SECONDS = 3600


class RoomService:
    """Virtual-office rooms (Cosmos port). The organization is ALWAYS the signed-in user's
    organization (the "space"). Permanent rooms need a management role; anyone may create a
    temporary room. Admins/managers may change or delete any room; an employee may only touch
    their own temporary room."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.repo = RoomRepository(db)

    def _is_management(self) -> bool:
        return self.user.role in _MANAGEMENT

    def _get_or_404(self, room_id: uuid.UUID) -> Room:
        room = self.repo.get(self.organization_id, room_id)
        if room is None:
            raise NotFoundError("Room not found")
        return room

    def _display_name(self) -> str:
        emp = self.user.employee
        if emp is not None:
            full = f"{emp.first_name or ''} {emp.last_name or ''}".strip()
            if full:
                return full
        return self.user.email

    def create(self, data: RoomCreate) -> RoomResponse:
        if data.type == RoomType.PERMANENT and not self._is_management():
            raise ForbiddenError("Only admins or managers can create permanent rooms")
        room = Room(
            organization_id=self.organization_id,
            name=data.name,
            type=data.type,
            capacity=data.capacity,
            description=data.description,
            scheduled_at=data.scheduled_at,
            created_by_user_id=self.user.id,
        )
        self.repo.add(room)
        return RoomResponse.model_validate(room)

    def list(self, offset: int, limit: int) -> tuple[list[RoomResponse], int]:
        rows, total = self.repo.list(self.organization_id, offset, limit)
        return [RoomResponse.model_validate(r) for r in rows], total

    def get(self, room_id: uuid.UUID) -> RoomResponse:
        return RoomResponse.model_validate(self._get_or_404(room_id))

    def update(self, room_id: uuid.UUID, data: RoomUpdate) -> RoomResponse:
        room = self._get_or_404(room_id)
        if not self._is_management() and room.created_by_user_id != self.user.id:
            raise ForbiddenError("You cannot edit this room")
        fields = data.model_dump(exclude_unset=True)
        if fields.get("type") == RoomType.PERMANENT and not self._is_management():
            raise ForbiddenError("Only admins or managers can make a room permanent")
        for key, value in fields.items():
            setattr(room, key, value)
        self.db.flush()
        return RoomResponse.model_validate(room)

    def delete(self, room_id: uuid.UUID) -> None:
        room = self._get_or_404(room_id)
        if self._is_management() or (room.type == RoomType.TEMPORARY and room.created_by_user_id == self.user.id):
            self.repo.delete(room)
            return
        raise ForbiddenError("You do not have permission to delete this room")

    def moderate(self, room_id: uuid.UUID, identity: str, action: str, track_sid: str | None = None) -> dict:
        """Mute or remove a participant (ADMIN/MANAGER or the room creator). Best-effort against
        LiveKit; returns whether the action reached the media server."""
        room = self._get_or_404(room_id)
        if not (self._is_management() or room.created_by_user_id == self.user.id):
            raise ForbiddenError("Only an admin/manager or the room creator can moderate participants")
        rid = str(room.id)
        if action == "remove":
            ok = livekit.remove_participant(rid, identity)
        elif action == "mute":
            ok = livekit.mute_track(rid, identity, track_sid or "", True)
        else:
            raise BusinessRuleError("Unknown moderation action (use 'mute' or 'remove')")
        return {"action": action, "identity": identity, "ok": ok}

    def end_room(self, room_id: uuid.UUID) -> None:
        """Disconnect everyone from the room (LiveKit kill-switch). ADMIN/MANAGER may end any
        room; an employee only their own. The room record is kept (permanent rooms persist)."""
        room = self._get_or_404(room_id)
        if not (self._is_management() or room.created_by_user_id == self.user.id):
            raise ForbiddenError("Only an admin/manager or the room creator can end the room")
        livekit.delete_room(str(room.id))

    def join_token(self, room_id: uuid.UUID) -> RoomTokenResponse:
        """A short-lived LiveKit token that lets the caller publish and subscribe in the room.
        Reuses Trackora's LiveKit integration; the LiveKit room name is the room's id."""
        room = self._get_or_404(room_id)
        identity = str(self.user.id)
        token = livekit.meeting_token(str(room.id), identity, self._display_name(), _TOKEN_TTL_SECONDS)
        return RoomTokenResponse(
            token=token, server_url=livekit.public_url(), room_name=room.name, participant_identity=identity
        )
