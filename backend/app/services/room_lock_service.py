"""Room Lock & Knock business logic for the Virtual Office (Cosmos port)."""

from datetime import datetime, timedelta, timezone
import uuid

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ForbiddenError, NotFoundError
from app.models.chat_message import ChatMessage
from app.models.employee import Employee
from app.models.enums import UserRole
from app.models.presence import Presence, PresenceStatus
from app.models.room import Room, RoomKnockRequest, RoomLock
from app.models.user import User
from app.schemas.room import RoomKnockResponse, RoomLocksSnapshot, RoomLockState

_PRESENCE_STALE_SECONDS = 90
_OFFICE_HEARTBEAT_STALE_SECONDS = 60
_KNOCK_PENDING_TTL_SECONDS = 300
_KNOCK_OUTCOME_RETENTION_SECONDS = 60
_LOCK_AUTHORIZED_ROLES = (
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.TEAM_LEAD,
)


def _aware(dt: datetime | None, fallback: datetime) -> datetime:
    if dt is None:
        return fallback
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _is_active_occupant(pres: Presence, now: datetime) -> bool:
    if pres.status == PresenceStatus.OFFLINE:
        return False
    if pres.office_heartbeat_at is not None:
        hb = _aware(pres.office_heartbeat_at, now)
        return (now - hb) <= timedelta(seconds=_OFFICE_HEARTBEAT_STALE_SECONDS)
    if pres.updated_at is None:
        return True
    upd = _aware(pres.updated_at, now)
    return (now - upd) <= timedelta(seconds=_PRESENCE_STALE_SECONDS)


def _normalize_room_name(room_name: str) -> str:
    clean = room_name.strip()
    if not clean:
        raise BusinessRuleError("Room name is required")
    if clean == "Reception Area" or clean.startswith("Desk "):
        raise BusinessRuleError("Only cabins and meeting rooms can be locked")
    return clean


def _user_name_map(db: Session, organization_id: uuid.UUID, user_ids: set[uuid.UUID]) -> dict[uuid.UUID, str]:
    if not user_ids:
        return {}
    rows = db.execute(
        select(User.id, Employee.first_name, Employee.last_name, User.full_name, User.email)
        .outerjoin(Employee, User.id == Employee.user_id)
        .where(User.organization_id == organization_id, User.id.in_(user_ids))
    ).all()
    names: dict[uuid.UUID, str] = {}
    for uid, first, last, full_name, email in rows:
        emp_name = f"{first or ''} {last or ''}".strip()
        names[uid] = emp_name or (full_name or "").strip() or email
    return names


def reconcile_room_locks(db: Session, organization_id: uuid.UUID, now: datetime | None = None) -> bool:
    """Validate every locked cabin against live lock-eligible occupants.

    - If the current lock owner is still inside the cabin (with an authorized role), keep ownership unchanged.
    - If the lock owner left, went offline, or timed out, transfer ownership to the
      earliest remaining Admin/Manager/Team Lead inside that cabin (by desk_entered_at).
    - If no eligible lock owner remains inside, unlock the cabin, clear locked_by_user_id,
      and cancel any pending knock requests for that cabin.
    """
    check_now = now or clock.utcnow()
    changed = False

    stale_cutoff = check_now - timedelta(seconds=_KNOCK_PENDING_TTL_SECONDS)
    expired_knocks = db.scalars(
        select(RoomKnockRequest).where(
            RoomKnockRequest.organization_id == organization_id,
            RoomKnockRequest.status == "PENDING",
            RoomKnockRequest.created_at < stale_cutoff,
        )
    ).all()
    for knock in expired_knocks:
        knock.status = "CANCELLED"
        knock.responded_at = check_now
        changed = True

    active_locks = db.scalars(
        select(RoomLock).where(
            RoomLock.organization_id == organization_id,
            RoomLock.is_locked.is_(True),
        )
    ).all()
    if not active_locks:
        if changed:
            db.flush()
        return changed

    rows = db.execute(
        select(Presence, User.role)
        .join(User, Presence.user_id == User.id)
        .where(Presence.organization_id == organization_id)
    ).all()
    occupants_by_room: dict[str, list[Presence]] = {}
    for pres, role in rows:
        if role in _LOCK_AUTHORIZED_ROLES and _is_active_occupant(pres, check_now):
            occupants_by_room.setdefault(pres.current_desk, []).append(pres)

    for lock in active_locks:
        occupants = occupants_by_room.get(lock.room_name, [])
        occupant_ids = {p.user_id for p in occupants}
        if lock.locked_by_user_id is not None and lock.locked_by_user_id in occupant_ids:
            continue

        if occupants:
            occupants.sort(
                key=lambda p: (
                    _aware(p.desk_entered_at or p.updated_at, check_now),
                    _aware(p.updated_at, check_now),
                    str(p.user_id),
                )
            )
            lock.locked_by_user_id = occupants[0].user_id
            lock.updated_at = check_now
            changed = True
        else:
            lock.is_locked = False
            lock.locked_by_user_id = None
            lock.locked_at = None
            lock.updated_at = check_now
            pending = db.scalars(
                select(RoomKnockRequest).where(
                    RoomKnockRequest.organization_id == organization_id,
                    RoomKnockRequest.room_name == lock.room_name,
                    RoomKnockRequest.status == "PENDING",
                )
            ).all()
            for knock in pending:
                knock.status = "CANCELLED"
                knock.responded_at = check_now
            changed = True

    if changed:
        db.flush()
    return changed


FLOOR_CABIN_NAMES = frozenset(
    {
        "Cabin 1",
        "Cabin 2",
        "Cabin 3",
        "Cabin 4",
        "Cabin 5",
        "War Room",
        "Reception Area",
    }
)
_INTERNAL_FLOOR_DESCRIPTIONS = frozenset(
    {
        "Virtual office space",
        "Virtual office shared space",
    }
)


def reconcile_empty_floor_cabin_chats(
    db: Session,
    organization_id: uuid.UUID,
    now: datetime | None = None,
    exclude_user_id: uuid.UUID | None = None,
    only_room_names: set[str] | None = None,
) -> int:
    """Delete transient chat messages in floor cabins that have zero active occupants.

    Channels (# announcements, # general, # introductions) and Team Meeting Rooms
    are never touched so org channels and scheduled meeting histories remain intact.
    """
    target_names = (only_room_names & FLOOR_CABIN_NAMES) if only_room_names is not None else FLOOR_CABIN_NAMES
    if not target_names:
        return 0

    cabin_rooms = db.execute(
        select(Room.id, Room.name).where(
            Room.organization_id == organization_id,
            Room.name.in_(target_names),
            Room.description.in_(_INTERNAL_FLOOR_DESCRIPTIONS),
        )
    ).all()
    if not cabin_rooms:
        return 0

    check_now = now or clock.utcnow()
    presences = db.scalars(
        select(Presence).where(Presence.organization_id == organization_id)
    ).all()
    occupied_cabins: set[str] = set()
    for pres in presences:
        if exclude_user_id is not None and pres.user_id == exclude_user_id:
            continue
        if pres.current_desk in FLOOR_CABIN_NAMES and _is_active_occupant(pres, check_now):
            occupied_cabins.add(pres.current_desk)

    empty_room_ids = [rid for rid, rname in cabin_rooms if rname not in occupied_cabins]
    if not empty_room_ids:
        return 0

    res = db.execute(
        delete(ChatMessage).where(
            ChatMessage.organization_id == organization_id,
            ChatMessage.room_id.in_(empty_room_ids),
            ChatMessage.is_direct.is_(False),
        )
    )
    deleted = int(res.rowcount or 0)
    if deleted:
        db.flush()
    return deleted


class RoomLockService:
    """Manages cabin locks and knock requests within one organization."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id

    def _serialize_knock(self, knock: RoomKnockRequest, names: dict[uuid.UUID, str]) -> RoomKnockResponse:
        return RoomKnockResponse(
            id=knock.id,
            room_name=knock.room_name,
            requester_user_id=knock.requester_user_id,
            requester_name=names.get(knock.requester_user_id, "Colleague"),
            status=knock.status,
            responded_by_user_id=knock.responded_by_user_id,
            responded_at=knock.responded_at,
            created_at=knock.created_at,
        )

    def get_snapshot(self) -> RoomLocksSnapshot:
        now = clock.utcnow()
        changed = reconcile_room_locks(self.db, self.organization_id, now=now)
        if changed:
            self.db.commit()

        locks = self.db.scalars(
            select(RoomLock).where(
                RoomLock.organization_id == self.organization_id,
                RoomLock.is_locked.is_(True),
            )
        ).all()

        owned_room_names = (
            [lock.room_name for lock in locks if lock.locked_by_user_id == self.user.id]
            if self.user.role in _LOCK_AUTHORIZED_ROLES
            else []
        )

        incoming_knocks: list[RoomKnockRequest] = []
        if owned_room_names:
            incoming_knocks = list(
                self.db.scalars(
                    select(RoomKnockRequest)
                    .where(
                        RoomKnockRequest.organization_id == self.organization_id,
                        RoomKnockRequest.room_name.in_(owned_room_names),
                        RoomKnockRequest.status == "PENDING",
                    )
                    .order_by(RoomKnockRequest.created_at.asc())
                ).all()
            )

        outcome_cutoff = now - timedelta(seconds=_KNOCK_OUTCOME_RETENTION_SECONDS)
        my_recent_knocks = list(
            self.db.scalars(
                select(RoomKnockRequest)
                .where(
                    RoomKnockRequest.organization_id == self.organization_id,
                    RoomKnockRequest.requester_user_id == self.user.id,
                    RoomKnockRequest.created_at >= outcome_cutoff,
                )
                .order_by(RoomKnockRequest.created_at.desc())
            ).all()
        )

        user_ids: set[uuid.UUID] = {
            lock.locked_by_user_id for lock in locks if lock.locked_by_user_id is not None
        }
        user_ids.update(k.requester_user_id for k in incoming_knocks)
        user_ids.add(self.user.id)
        names = _user_name_map(self.db, self.organization_id, user_ids)

        lock_states = [
            RoomLockState(
                room_name=lock.room_name,
                is_locked=lock.is_locked,
                locked_by_user_id=lock.locked_by_user_id,
                locked_by_name=names.get(lock.locked_by_user_id, "Colleague") if lock.locked_by_user_id else None,
                locked_at=lock.locked_at,
            )
            for lock in locks
        ]
        return RoomLocksSnapshot(
            locks=lock_states,
            incoming_knocks=[self._serialize_knock(k, names) for k in incoming_knocks],
            my_knocks=[self._serialize_knock(k, names) for k in my_recent_knocks],
        )

    def toggle_lock(self, room_name: str, is_locked: bool) -> RoomLockState:
        if self.user.role not in _LOCK_AUTHORIZED_ROLES:
            raise ForbiddenError("Only Admins and Team Leads can lock or unlock office rooms")
        clean_room = _normalize_room_name(room_name)
        now = clock.utcnow()
        reconcile_room_locks(self.db, self.organization_id, now=now)

        lock = self.db.scalar(
            select(RoomLock).where(
                RoomLock.organization_id == self.organization_id,
                RoomLock.room_name == clean_room,
            )
        )

        if is_locked:
            pres = self.db.scalar(
                select(Presence).where(
                    Presence.organization_id == self.organization_id,
                    Presence.user_id == self.user.id,
                )
            )
            if (
                pres is None
                or pres.current_desk != clean_room
                or not _is_active_occupant(pres, now)
            ):
                raise ForbiddenError(f"Enter {clean_room} before locking it")

            if lock is not None and lock.is_locked and lock.locked_by_user_id != self.user.id:
                raise ForbiddenError(f"{clean_room} is already locked by the current lock owner")

            if lock is None:
                lock = RoomLock(
                    organization_id=self.organization_id,
                    room_name=clean_room,
                    is_locked=True,
                    locked_by_user_id=self.user.id,
                    locked_at=now,
                    updated_at=now,
                )
                self.db.add(lock)
            else:
                lock.is_locked = True
                lock.locked_by_user_id = self.user.id
                lock.locked_at = lock.locked_at or now
                lock.updated_at = now
        else:
            if lock is None or not lock.is_locked:
                return RoomLockState(room_name=clean_room, is_locked=False)
            if lock.locked_by_user_id is not None and lock.locked_by_user_id != self.user.id:
                raise ForbiddenError(f"Only the current lock owner can unlock {clean_room}")
            lock.is_locked = False
            lock.locked_by_user_id = None
            lock.locked_at = None
            lock.updated_at = now
            pending = self.db.scalars(
                select(RoomKnockRequest).where(
                    RoomKnockRequest.organization_id == self.organization_id,
                    RoomKnockRequest.room_name == clean_room,
                    RoomKnockRequest.status == "PENDING",
                )
            ).all()
            for knock in pending:
                knock.status = "CANCELLED"
                knock.responded_at = now

        self.db.commit()
        self.db.refresh(lock)
        names = _user_name_map(
            self.db,
            self.organization_id,
            {lock.locked_by_user_id} if lock.locked_by_user_id else set(),
        )
        return RoomLockState(
            room_name=lock.room_name,
            is_locked=lock.is_locked,
            locked_by_user_id=lock.locked_by_user_id,
            locked_by_name=names.get(lock.locked_by_user_id) if lock.locked_by_user_id else None,
            locked_at=lock.locked_at,
        )

    def create_knock(self, room_name: str) -> RoomKnockResponse:
        clean_room = _normalize_room_name(room_name)
        now = clock.utcnow()
        changed = reconcile_room_locks(self.db, self.organization_id, now=now)

        lock = self.db.scalar(
            select(RoomLock).where(
                RoomLock.organization_id == self.organization_id,
                RoomLock.room_name == clean_room,
            )
        )
        if lock is None or not lock.is_locked:
            if changed:
                self.db.commit()
            raise BusinessRuleError(f"{clean_room} is not locked — you can enter directly")

        pres = self.db.scalar(
            select(Presence).where(
                Presence.organization_id == self.organization_id,
                Presence.user_id == self.user.id,
            )
        )
        if pres is not None and pres.current_desk == clean_room and _is_active_occupant(pres, now):
            raise BusinessRuleError(f"You are already inside {clean_room}")

        existing = self.db.scalar(
            select(RoomKnockRequest).where(
                RoomKnockRequest.organization_id == self.organization_id,
                RoomKnockRequest.room_name == clean_room,
                RoomKnockRequest.requester_user_id == self.user.id,
                RoomKnockRequest.status == "PENDING",
            )
        )
        if existing is not None:
            if changed:
                self.db.commit()
            names = _user_name_map(self.db, self.organization_id, {self.user.id})
            return self._serialize_knock(existing, names)

        knock = RoomKnockRequest(
            organization_id=self.organization_id,
            room_name=clean_room,
            requester_user_id=self.user.id,
            status="PENDING",
            created_at=now,
        )
        self.db.add(knock)
        self.db.commit()
        self.db.refresh(knock)
        names = _user_name_map(self.db, self.organization_id, {self.user.id})
        return self._serialize_knock(knock, names)

    def respond_knock(self, knock_id: uuid.UUID, action: str) -> RoomKnockResponse:
        if self.user.role not in _LOCK_AUTHORIZED_ROLES:
            raise ForbiddenError("Only Admins and Team Leads can respond to knock requests")
        now = clock.utcnow()
        reconcile_room_locks(self.db, self.organization_id, now=now)

        knock = self.db.scalar(
            select(RoomKnockRequest).where(
                RoomKnockRequest.organization_id == self.organization_id,
                RoomKnockRequest.id == knock_id,
            )
        )
        if knock is None:
            raise NotFoundError("Knock request not found")

        lock = self.db.scalar(
            select(RoomLock).where(
                RoomLock.organization_id == self.organization_id,
                RoomLock.room_name == knock.room_name,
            )
        )
        if lock is None or not lock.is_locked:
            raise BusinessRuleError(f"{knock.room_name} is no longer locked")
        if lock.locked_by_user_id != self.user.id:
            raise ForbiddenError("Only the current room lock owner can respond to knock requests")

        if knock.status == "PENDING":
            knock.status = "APPROVED" if action == "approve" else "DECLINED"
            knock.responded_by_user_id = self.user.id
            knock.responded_at = now
            self.db.commit()
            self.db.refresh(knock)

        names = _user_name_map(self.db, self.organization_id, {knock.requester_user_id})
        return self._serialize_knock(knock, names)
