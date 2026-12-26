from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import timedelta
from typing import List

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ForbiddenError, NotFoundError
from app.integrations import livekit
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import UserRole
from app.models.notification import Notification, NotificationEventType
from app.models.room import Room, RoomAllowedMember, RoomJoinRequest, RoomType
from app.models.user import User
from app.repositories.room_repository import RoomRepository
from app.schemas.room import (
    RoomAllowedMemberInfo,
    RoomCreate,
    RoomJoinRequestResponse,
    RoomJoinStatusResponse,
    RoomResponse,
    RoomTokenResponse,
    RoomUpdate,
)

_MANAGEMENT = (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER, UserRole.TEAM_LEAD)
_ORG_WIDE_VIEWERS = (UserRole.SUPER_ADMIN, UserRole.ADMIN)
_INTERNAL_FLOOR_DESCRIPTIONS = ("Virtual office space", "Virtual office shared space")
_SCHEDULED_ROOM_EXPIRE_MINUTES = 30
_TOKEN_TTL_SECONDS = 3600


def _display_name_for_parts(
    first: str | None, last: str | None, full_name: str | None, email: str
) -> str:
    emp_name = f"{first or ''} {last or ''}".strip()
    return emp_name or (full_name or "").strip() or email


class RoomService:
    """Virtual-office rooms (Cosmos port). The organization is ALWAYS the signed-in user's
    organization (the "space"). Only Admins and Team Leads (plus Managers / Super Admins) may
    create meeting rooms; scheduled rooms automatically delete 30 minutes after their
    scheduled start time unless manually deleted sooner. Assigned members join directly;
    unassigned callers must ask the creator for permission (knock & ask)."""

    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.repo = RoomRepository(db)

    def _is_management(self) -> bool:
        return self.user.role in _MANAGEMENT

    def _purge_expired_rooms(self) -> None:
        """Delete meeting rooms whose scheduled_at + 30 minutes has elapsed."""
        cutoff = clock.utcnow() - timedelta(minutes=_SCHEDULED_ROOM_EXPIRE_MINUTES)
        expired = self.db.scalars(
            select(Room).where(
                Room.organization_id == self.organization_id,
                Room.scheduled_at.is_not(None),
                Room.scheduled_at <= cutoff,
                Room.description.notin_(_INTERNAL_FLOOR_DESCRIPTIONS),
            )
        ).all()
        if not expired:
            return
        for room in expired:
            self.db.delete(room)
        self.db.commit()

    def _get_or_404(self, room_id: uuid.UUID) -> Room:
        self._purge_expired_rooms()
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
        return (self.user.full_name or "").strip() or self.user.email

    def _sync_allowed_members(self, room: Room, user_ids: Sequence[uuid.UUID]) -> None:
        """Replace allowed members for `room`, keeping only active users in the same org."""
        deduped = list(dict.fromkeys(user_ids))
        valid_ids: list[uuid.UUID] = []
        if deduped:
            valid_ids = list(
                self.db.scalars(
                    select(User.id).where(
                        User.organization_id == self.organization_id,
                        User.is_active.is_(True),
                        User.id.in_(deduped),
                    )
                ).all()
            )
        existing = self.db.scalars(
            select(RoomAllowedMember).where(
                RoomAllowedMember.organization_id == self.organization_id,
                RoomAllowedMember.room_id == room.id,
            )
        ).all()
        existing_by_user = {row.user_id: row for row in existing}
        target_set = {uid for uid in valid_ids if uid != room.created_by_user_id}

        for uid, row in existing_by_user.items():
            if uid not in target_set:
                self.db.delete(row)

        for uid in target_set:
            if uid not in existing_by_user:
                self.db.add(
                    RoomAllowedMember(
                        organization_id=self.organization_id,
                        room_id=room.id,
                        user_id=uid,
                    )
                )
        self.db.flush()

    def _can_enter_room(self, room: Room) -> bool:
        if not room.is_restricted:
            return True
        if room.created_by_user_id == self.user.id:
            return True
        allowed = self.db.scalar(
            select(RoomAllowedMember.id).where(
                RoomAllowedMember.organization_id == self.organization_id,
                RoomAllowedMember.room_id == room.id,
                RoomAllowedMember.user_id == self.user.id,
            )
        )
        return allowed is not None

    def _user_profile_map(self, user_ids: set[uuid.UUID]) -> dict[uuid.UUID, tuple[str, str, str, str | None]]:
        if not user_ids:
            return {}
        rows = self.db.execute(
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
            .where(User.organization_id == self.organization_id, User.id.in_(user_ids))
        ).all()
        out: dict[uuid.UUID, tuple[str, str, str, str | None]] = {}
        for uid, first, last, full_name, email, role, dept_name in rows:
            out[uid] = (
                _display_name_for_parts(first, last, full_name, email),
                email,
                role.value if hasattr(role, "value") else str(role),
                dept_name,
            )
        return out

    def _serialize_rooms(self, rooms: Sequence[Room]) -> list[RoomResponse]:
        if not rooms:
            return []
        room_ids = [r.id for r in rooms]
        member_rows = self.db.execute(
            select(
                RoomAllowedMember.room_id,
                User.id,
                Employee.first_name,
                Employee.last_name,
                User.full_name,
                User.email,
                User.role,
                Department.name,
            )
            .join(User, RoomAllowedMember.user_id == User.id)
            .outerjoin(Employee, User.id == Employee.user_id)
            .outerjoin(Department, Employee.department_id == Department.id)
            .where(
                RoomAllowedMember.organization_id == self.organization_id,
                RoomAllowedMember.room_id.in_(room_ids),
            )
            .order_by(RoomAllowedMember.created_at)
        ).all()

        members_by_room: dict[uuid.UUID, list[RoomAllowedMemberInfo]] = {}
        member_ids_by_room: dict[uuid.UUID, set[uuid.UUID]] = {}
        for rid, uid, first, last, full_name, email, role, dept_name in member_rows:
            members_by_room.setdefault(rid, []).append(
                RoomAllowedMemberInfo(
                    user_id=uid,
                    name=_display_name_for_parts(first, last, full_name, email),
                    email=email,
                    role=role.value if hasattr(role, "value") else str(role),
                    department_name=dept_name,
                )
            )
            member_ids_by_room.setdefault(rid, set()).add(uid)

        creator_ids = {r.created_by_user_id for r in rooms if r.created_by_user_id is not None}
        creators = self._user_profile_map(creator_ids)

        out: list[RoomResponse] = []
        for r in rooms:
            creator_name = creators[r.created_by_user_id][0] if r.created_by_user_id in creators else None
            allowed_ids = member_ids_by_room.get(r.id, set())
            can_join = (
                (not r.is_restricted)
                or (r.created_by_user_id == self.user.id)
                or (self.user.id in allowed_ids)
            )
            out.append(
                RoomResponse(
                    id=r.id,
                    organization_id=r.organization_id,
                    name=r.name,
                    type=r.type,
                    capacity=r.capacity,
                    description=r.description,
                    created_by_user_id=r.created_by_user_id,
                    created_by_name=creator_name,
                    scheduled_at=r.scheduled_at,
                    is_restricted=r.is_restricted,
                    allowed_members=members_by_room.get(r.id, []),
                    can_join_directly=can_join,
                    created_at=r.created_at,
                    updated_at=r.updated_at,
                )
            )
        return out

    def _serialize_join_requests(
        self, reqs: Sequence[RoomJoinRequest], room_names: dict[uuid.UUID, str]
    ) -> list[RoomJoinRequestResponse]:
        if not reqs:
            return []
        profiles = self._user_profile_map({r.requester_user_id for r in reqs})
        out: list[RoomJoinRequestResponse] = []
        for r in reqs:
            name, email, _role, dept = profiles.get(
                r.requester_user_id, ("Teammate", "", "EMPLOYEE", None)
            )
            out.append(
                RoomJoinRequestResponse(
                    id=r.id,
                    room_id=r.room_id,
                    room_name=room_names.get(r.room_id, "Meeting Room"),
                    requester_user_id=r.requester_user_id,
                    requester_name=name,
                    requester_email=email,
                    requester_department=dept,
                    status=r.status,
                    responded_by_user_id=r.responded_by_user_id,
                    responded_at=r.responded_at,
                    created_at=r.created_at,
                )
            )
        return out

    def create(self, data: RoomCreate) -> RoomResponse:
        if self.user.role == UserRole.GUEST:
            raise ForbiddenError("Guests cannot create rooms")
        is_internal_floor = data.description.strip() in _INTERNAL_FLOOR_DESCRIPTIONS
        if not is_internal_floor and not self._is_management():
            raise ForbiddenError("Only Admins and Team Leads can create meeting rooms")
        is_restricted = (
            data.is_restricted
            if data.is_restricted is not None
            else len(data.allowed_user_ids) > 0
        )
        room = Room(
            organization_id=self.organization_id,
            name=data.name,
            type=RoomType.TEMPORARY,
            capacity=data.capacity,
            description=data.description,
            scheduled_at=data.scheduled_at,
            is_restricted=is_restricted,
            created_by_user_id=self.user.id,
        )
        self.repo.add(room)
        if data.allowed_user_ids:
            self._sync_allowed_members(room, data.allowed_user_ids)
        self.db.commit()
        self.db.refresh(room)
        return self._serialize_rooms([room])[0]

    def list(self, offset: int, limit: int) -> tuple[list[RoomResponse], int]:
        self._purge_expired_rooms()
        visible_for = self.user.id if self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT) else None
        rows, total = self.repo.list(
            self.organization_id,
            offset,
            limit,
            visible_for_user_id=visible_for,
            internal_descriptions=_INTERNAL_FLOOR_DESCRIPTIONS,
        )
        return self._serialize_rooms(rows), total

    def get(self, room_id: uuid.UUID) -> RoomResponse:
        return self._serialize_rooms([self._get_or_404(room_id)])[0]

    def update(self, room_id: uuid.UUID, data: RoomUpdate) -> RoomResponse:
        room = self._get_or_404(room_id)
        is_org_admin = self.user.role in _ORG_WIDE_VIEWERS
        if not (is_org_admin or (self._is_management() and room.created_by_user_id == self.user.id)):
            raise ForbiddenError("Only an Admin or the Team Lead who created this room can edit it")
        fields = data.model_dump(exclude_unset=True)
        allowed_user_ids = fields.pop("allowed_user_ids", None)
        fields.pop("type", None)
        for key, value in fields.items():
            if key == "is_restricted" and value is None:
                continue
            setattr(room, key, value)
        if allowed_user_ids is not None:
            self._sync_allowed_members(room, allowed_user_ids)
            if "is_restricted" not in fields:
                room.is_restricted = len(allowed_user_ids) > 0
        self.db.commit()
        self.db.refresh(room)
        return self._serialize_rooms([room])[0]

    def delete(self, room_id: uuid.UUID) -> None:
        room = self._get_or_404(room_id)
        is_org_admin = self.user.role in _ORG_WIDE_VIEWERS
        if is_org_admin or (self._is_management() and room.created_by_user_id == self.user.id):
            self.repo.delete(room)
            self.db.commit()
            return
        raise ForbiddenError("Only an Admin or the Team Lead who created this room can delete it")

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
        Reuses Trackora's LiveKit integration; restricted rooms require membership or creator approval."""
        room = self._get_or_404(room_id)
        if not self._can_enter_room(room):
            raise ForbiddenError("Ask the room creator for permission to join this meeting")
        identity = str(self.user.id)
        token = livekit.meeting_token(str(room.id), identity, self._display_name(), _TOKEN_TTL_SECONDS)
        return RoomTokenResponse(
            token=token, server_url=livekit.public_url(), room_name=room.name, participant_identity=identity
        )

    def join_status(self, room_id: uuid.UUID) -> RoomJoinStatusResponse:
        room = self._get_or_404(room_id)
        can_join = self._can_enter_room(room)
        latest = self.db.scalar(
            select(RoomJoinRequest)
            .where(
                RoomJoinRequest.organization_id == self.organization_id,
                RoomJoinRequest.room_id == room.id,
                RoomJoinRequest.requester_user_id == self.user.id,
            )
            .order_by(RoomJoinRequest.created_at.desc())
        )
        creators = self._user_profile_map(
            {room.created_by_user_id} if room.created_by_user_id is not None else set()
        )
        creator_name = creators[room.created_by_user_id][0] if room.created_by_user_id in creators else None
        req_out = (
            self._serialize_join_requests([latest], {room.id: room.name})[0]
            if latest is not None
            else None
        )
        return RoomJoinStatusResponse(
            room_id=room.id,
            room_name=room.name,
            is_restricted=room.is_restricted,
            can_join=can_join,
            created_by_name=creator_name,
            request=req_out,
        )

    def request_join(self, room_id: uuid.UUID) -> RoomJoinRequestResponse:
        room = self._get_or_404(room_id)
        if self._can_enter_room(room):
            raise BusinessRuleError("You already have access to join this meeting directly")

        existing = self.db.scalar(
            select(RoomJoinRequest).where(
                RoomJoinRequest.organization_id == self.organization_id,
                RoomJoinRequest.room_id == room.id,
                RoomJoinRequest.requester_user_id == self.user.id,
                RoomJoinRequest.status == "PENDING",
            )
        )
        if existing is not None:
            return self._serialize_join_requests([existing], {room.id: room.name})[0]

        now = clock.utcnow()
        req = RoomJoinRequest(
            organization_id=self.organization_id,
            room_id=room.id,
            requester_user_id=self.user.id,
            status="PENDING",
            created_at=now,
        )
        self.db.add(req)
        if room.created_by_user_id is not None and room.created_by_user_id != self.user.id:
            self.db.add(
                Notification(
                    organization_id=self.organization_id,
                    recipient_user_id=room.created_by_user_id,
                    sender_name=self._display_name(),
                    title=f"Meeting join request: {room.name}",
                    message=f"{self._display_name()} is asking to join {room.name}.",
                    event_type=NotificationEventType.COMMENT,
                    action_url="/me/rooms/list",
                )
            )
        self.db.commit()
        self.db.refresh(req)
        return self._serialize_join_requests([req], {room.id: room.name})[0]

    def list_incoming_join_requests(self) -> List[RoomJoinRequestResponse]:
        self._purge_expired_rooms()
        my_rooms = self.db.execute(
            select(Room.id, Room.name).where(
                Room.organization_id == self.organization_id,
                Room.created_by_user_id == self.user.id,
            )
        ).all()
        if not my_rooms:
            return []
        room_names = {rid: name for rid, name in my_rooms}
        reqs = self.db.scalars(
            select(RoomJoinRequest)
            .where(
                RoomJoinRequest.organization_id == self.organization_id,
                RoomJoinRequest.room_id.in_(list(room_names.keys())),
                RoomJoinRequest.status == "PENDING",
            )
            .order_by(RoomJoinRequest.created_at.desc())
        ).all()
        return self._serialize_join_requests(reqs, room_names)

    def respond_join_request(self, request_id: uuid.UUID, action: str) -> RoomJoinRequestResponse:
        req = self.db.scalar(
            select(RoomJoinRequest).where(
                RoomJoinRequest.organization_id == self.organization_id,
                RoomJoinRequest.id == request_id,
            )
        )
        if req is None:
            raise NotFoundError("Join request not found")

        room = self._get_or_404(req.room_id)
        is_creator = room.created_by_user_id == self.user.id
        creator_missing = room.created_by_user_id is None and self.user.role in (
            UserRole.SUPER_ADMIN,
            UserRole.ADMIN,
        )
        if not (is_creator or creator_missing):
            raise ForbiddenError("Only the room creator can approve or decline join requests")

        if req.status == "PENDING":
            now = clock.utcnow()
            if action == "approve":
                req.status = "APPROVED"
                existing_member = self.db.scalar(
                    select(RoomAllowedMember.id).where(
                        RoomAllowedMember.organization_id == self.organization_id,
                        RoomAllowedMember.room_id == room.id,
                        RoomAllowedMember.user_id == req.requester_user_id,
                    )
                )
                if existing_member is None:
                    self.db.add(
                        RoomAllowedMember(
                            organization_id=self.organization_id,
                            room_id=room.id,
                            user_id=req.requester_user_id,
                        )
                    )
            else:
                req.status = "DECLINED"
            req.responded_by_user_id = self.user.id
            req.responded_at = now
            self.db.commit()
            self.db.refresh(req)

        return self._serialize_join_requests([req], {room.id: room.name})[0]
