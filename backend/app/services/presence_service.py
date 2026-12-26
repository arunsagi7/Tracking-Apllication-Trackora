from collections.abc import Sequence
from datetime import datetime, timedelta, timezone
import uuid

from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.models.attendance import BreakSession, WorkSession
from app.models.employee import Employee
from app.models.enums import SessionStatus, UserRole
from app.models.notification import Notification, NotificationEventType
from app.models.presence import Presence, PresenceStatus
from app.models.user import User
from app.repositories.notification_repository import NotificationRepository
from app.repositories.presence_repository import PresenceRepository
from app.schemas.presence import PresenceResponse, PresenceUpdate, VisitResult
from app.services.room_lock_service import FLOOR_CABIN_NAMES, reconcile_empty_floor_cabin_chats, reconcile_room_locks

_STALE_SECONDS = 90
VISIT_TITLE = "Coming to you"
VISIT_REPEAT_SECONDS = 60  # one "coming to you" per sender and colleague per minute, against spam
_DESK_XS = (462, 554, 646, 738, 830)
_DESK_YS = (294, 386, 478, 570, 662, 754)
_DESK_SLOTS = [
    (f"Desk {row * 5 + col + 1}", x + 37, y + 32)
    for row, y in enumerate(_DESK_YS)
    for col, x in enumerate(_DESK_XS)
]


def _pick_desk_slot(used_desks: set[str], fallback_index: int) -> tuple[str, int, int]:
    for desk_name, dx, dy in _DESK_SLOTS:
        if desk_name not in used_desks:
            return desk_name, dx, dy
    desk_name, dx, dy = _DESK_SLOTS[fallback_index % len(_DESK_SLOTS)]
    return desk_name, dx, dy


def _name(first: str | None, last: str | None, email: str, full_name: str | None = None) -> str:
    full = f"{first or ''} {last or ''}".strip()
    return full or (full_name or "").strip() or email


def _is_stale(updated_at: datetime | None, now: datetime) -> bool:
    if updated_at is None:
        return False
    ts = updated_at if updated_at.tzinfo is not None else updated_at.replace(tzinfo=timezone.utc)
    return (now - ts) > timedelta(seconds=_STALE_SECONDS)


class PresenceService:
    """Live office presence (Cosmos port). Organization is always the signed-in user's."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.repo = PresenceRepository(db)

    def _to_response(
        self,
        row,
        now: datetime | None = None,
        active_worker_ids: set[uuid.UUID] | None = None,
    ) -> PresenceResponse:
        pres, first, last, full_name, email, role = row
        check_now = now or clock.utcnow()
        is_working = bool(active_worker_ids and pres.user_id in active_worker_ids)
        is_stale = (
            not is_working
            and pres.status != PresenceStatus.OFFLINE
            and _is_stale(pres.updated_at, check_now)
        )
        status = PresenceStatus.OFFLINE if is_stale else pres.status
        is_camera_on = False if is_stale else pres.is_camera_on
        is_muted = True if is_stale else pres.is_muted
        return PresenceResponse(
            user_id=pres.user_id, user_name=_name(first, last, email, full_name), user_email=email, user_role=role,
            status=status, current_desk=pres.current_desk, x=pres.x, y=pres.y,
            is_camera_on=is_camera_on, is_muted=is_muted,
            desk_entered_at=pres.desk_entered_at, updated_at=pres.updated_at,
        )

    def _ensure_own(self) -> Presence:
        pres = self.repo.get_for_user(self.organization_id, self.user.id)
        if pres is None:
            now = clock.utcnow()
            pres = self.repo.add(
                Presence(organization_id=self.organization_id, user_id=self.user.id, desk_entered_at=now)
            )
        return pres

    def _sync_active_work_sessions(self, now: datetime) -> set[uuid.UUID]:
        """Ensure every clocked-in employee appears live in Virtual Office."""
        rows = self.db.execute(
            select(Employee.user_id, BreakSession.id)
            .join(WorkSession, WorkSession.employee_id == Employee.id)
            .outerjoin(
                BreakSession,
                and_(BreakSession.work_session_id == WorkSession.id, BreakSession.status == SessionStatus.ACTIVE),
            )
            .where(
                WorkSession.organization_id == self.organization_id,
                WorkSession.status == SessionStatus.ACTIVE,
                Employee.user_id.is_not(None),
            )
        ).all()
        if not rows:
            return set()

        existing = {
            p.user_id: p
            for p in self.db.scalars(select(Presence).where(Presence.organization_id == self.organization_id)).all()
        }
        used_desks = {
            p.current_desk
            for p in existing.values()
            if p.status != PresenceStatus.OFFLINE and p.current_desk
        }

        active_user_ids: set[uuid.UUID] = set()
        for idx, (uid, break_id) in enumerate(rows):
            if uid is None:
                continue
            active_user_ids.add(uid)
            pres = existing.get(uid)
            if pres is None:
                desk_name, dx, dy = _pick_desk_slot(used_desks, idx)
                used_desks.add(desk_name)
                pres = self.repo.add(
                    Presence(
                        organization_id=self.organization_id,
                        user_id=uid,
                        status=PresenceStatus.BUSY if break_id is not None else PresenceStatus.ONLINE,
                        current_desk=desk_name,
                        x=dx,
                        y=dy,
                        is_camera_on=False,
                        is_muted=True,
                        updated_at=now,
                    )
                )
                existing[uid] = pres
                continue

            if break_id is not None:
                pres.status = PresenceStatus.BUSY
            elif pres.status == PresenceStatus.OFFLINE:
                pres.status = PresenceStatus.ONLINE
            pres.updated_at = now
        self.db.flush()
        return active_user_ids

    def sync_work_state(self, status: PresenceStatus) -> None:
        """Mirror attendance clock-in/out/break transitions onto Virtual Office presence."""
        now = clock.utcnow()
        pres = self.repo.get_for_user(self.organization_id, self.user.id)
        if pres is None:
            if status == PresenceStatus.OFFLINE:
                return
            used_desks = set(
                self.db.scalars(
                    select(Presence.current_desk).where(
                        Presence.organization_id == self.organization_id,
                        Presence.status != PresenceStatus.OFFLINE,
                    )
                ).all()
            )
            desk_name, dx, dy = _pick_desk_slot(used_desks, 0)
            self.repo.add(
                Presence(
                    organization_id=self.organization_id,
                    user_id=self.user.id,
                    status=status,
                    current_desk=desk_name,
                    x=dx,
                    y=dy,
                    is_camera_on=False,
                    is_muted=True,
                    updated_at=now,
                )
            )
            return
        pres.status = status
        if status == PresenceStatus.OFFLINE:
            pres.is_camera_on = False
            pres.is_muted = True
            pres.office_heartbeat_at = None
        pres.updated_at = now
        self.db.flush()
        if status == PresenceStatus.OFFLINE:
            reconcile_room_locks(self.db, self.organization_id, now=now)
            reconcile_empty_floor_cabin_chats(self.db, self.organization_id, now=now)

    def list(self) -> list[PresenceResponse]:
        # Make sure the caller has an active presence row when viewing the floor,
        # and surface all currently clocked-in employees alongside them.
        now = clock.utcnow()
        pres = self._ensure_own()
        if pres.status == PresenceStatus.OFFLINE or _is_stale(pres.updated_at, now):
            pres.status = PresenceStatus.ONLINE
        if pres.desk_entered_at is None:
            pres.desk_entered_at = now
        pres.updated_at = now
        self.db.flush()
        active_worker_ids = self._sync_active_work_sessions(now)
        if reconcile_empty_floor_cabin_chats(self.db, self.organization_id, now=now):
            self.db.commit()
        return [
            self._to_response(r, now=now, active_worker_ids=active_worker_ids)
            for r in self.repo.list_with_user(self.organization_id)
        ]

    def update(self, data: PresenceUpdate) -> PresenceResponse:
        now = clock.utcnow()
        pres = self._ensure_own()
        previous_desk = pres.current_desk
        if (
            data.desk is not None
            and data.desk != previous_desk
            and data.desk in FLOOR_CABIN_NAMES
            and data.status != PresenceStatus.OFFLINE
        ):
            # Clear stale conversation from a previously empty cabin just before entering it.
            reconcile_empty_floor_cabin_chats(
                self.db,
                self.organization_id,
                now=now,
                exclude_user_id=self.user.id,
                only_room_names={data.desk},
            )
        if data.status is not None:
            pres.status = data.status
        if data.x is not None:
            pres.x = data.x
        if data.y is not None:
            pres.y = data.y
        if data.desk is not None:
            if data.desk != pres.current_desk or pres.desk_entered_at is None:
                pres.desk_entered_at = now
            pres.current_desk = data.desk
        elif pres.desk_entered_at is None:
            pres.desk_entered_at = now
        if data.is_camera_on is not None:
            pres.is_camera_on = bool(data.is_camera_on)
        if data.is_muted is not None:
            pres.is_muted = bool(data.is_muted)
        if pres.status == PresenceStatus.OFFLINE:
            pres.office_heartbeat_at = None
        else:
            pres.office_heartbeat_at = now
        pres.updated_at = now
        self.db.flush()
        reconcile_room_locks(self.db, self.organization_id, now=now)
        reconcile_empty_floor_cabin_chats(self.db, self.organization_id, now=now)
        self.db.commit()
        row = self.repo.row_for_user(self.organization_id, self.user.id)
        return self._to_response(row, now=now)

    # ---- "coming to you" -------------------------------------------------------------------
    def _own_name(self) -> str:
        emp = self.user.employee
        return (_name(emp.first_name if emp else None, emp.last_name if emp else None, "")
                or (self.user.full_name or "").strip() or self.user.email)

    def visit(self, user_ids: Sequence[uuid.UUID]) -> VisitResult:
        """Notify colleagues (same organization, active, not the caller) that the caller is walking over.

        Saved as a normal in-app notification, so it also shows in the bell and reaches someone whose live
        video connection is down. A sender alerts the same colleague at most once per VISIT_REPEAT_SECONDS.
        """
        wanted = {uid for uid in user_ids if uid != self.user.id}
        if not wanted:
            return VisitResult(notified=0)
        recipients = self.db.scalars(select(User).where(
            User.organization_id == self.organization_id, User.id.in_(wanted), User.is_active.is_(True))).all()
        now = clock.utcnow()
        sender = self._own_name()
        since = now - timedelta(seconds=VISIT_REPEAT_SECONDS)
        recent = set(self.db.scalars(select(Notification.recipient_user_id).where(
            Notification.organization_id == self.organization_id,
            Notification.recipient_user_id.in_([r.id for r in recipients]),
            Notification.title == VISIT_TITLE, Notification.sender_name == sender,
            Notification.created_at >= since)))
        notifications = NotificationRepository(self.db)
        sent = 0
        for r in recipients:
            if r.id in recent:
                continue
            notifications.create(Notification(
                organization_id=self.organization_id, recipient_user_id=r.id, sender_name=sender,
                title=VISIT_TITLE, message=f"{sender} is coming to you in the virtual office",
                event_type=NotificationEventType.GENERAL,
                action_url="/guest/rooms" if r.role == UserRole.GUEST else "/me/rooms" if r.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT) else "/rooms",
                created_at=now,
            ))
            sent += 1
        self.db.commit()
        return VisitResult(notified=sent)
