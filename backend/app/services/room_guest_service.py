"""Virtual Office Option A Guest Access & Invite logic (Cosmos port)."""

from datetime import datetime, timedelta, timezone
import uuid

import jwt
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.exceptions import BusinessRuleError, ForbiddenError, NotFoundError, UnauthorizedError
from app.models.enums import UserRole
from app.models.organization import Organization
from app.models.presence import Presence, PresenceStatus
from app.models.room import GuestAccessGrant, GuestRoomAccessRequest
from app.models.user import User
from app.schemas.room import (
    GuestAccessRespondResponse,
    GuestAccessStatusResponse,
    GuestInviteCreateResponse,
    GuestInviteJoinResponse,
    GuestInviteValidateResponse,
    GuestRoomAccessRequestResponse,
)
from app.services.auth_service import AuthService

_ROOM_APPROVERS = (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER, UserRole.TEAM_LEAD)
_INVITE_AUD = "trackora-guest-invite"
_INVITE_TTL_DAYS = 7

# Canonical office zone IDs -> (display name, spawn x, spawn y)
_ZONE_INFO: dict[str, tuple[str, int, int]] = {
    "cabin-1": ("Cabin 1", 235, 428),
    "cabin-2": ("Cabin 2", 235, 164),
    "cabin-3": ("Cabin 3", 680, 156),
    "cabin-4": ("Cabin 4", 1125, 512),
    "cabin-5": ("Cabin 5", 1125, 736),
    "war-room": ("War Room", 1125, 216),
    "reception": ("Reception Area", 235, 704),
}


def _zone_meta(room_id: str) -> tuple[str, str, int, int]:
    clean = room_id.strip().lower()
    if clean in _ZONE_INFO:
        name, x, y = _ZONE_INFO[clean]
        return clean, name, x, y
    pretty = room_id.strip() or "Reception Area"
    return clean or "reception", pretty, 235, 704


def _serialize_request(req: GuestRoomAccessRequest) -> GuestRoomAccessRequestResponse:
    return GuestRoomAccessRequestResponse(
        id=req.id,
        guest_user_id=req.guest_user_id,
        guest_name=req.guest_name,
        requested_room=req.requested_room,
        requested_room_name=req.requested_room_name,
        status=req.status,
        responded_by_user_id=req.responded_by_user_id,
        responded_at=req.responded_at,
        created_at=req.created_at,
    )


def _sign_guest_invite(org_id: uuid.UUID, room_id: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "org_id": str(org_id),
        "room_id": room_id,
        "aud": _INVITE_AUD,
        "iss": get_settings().JWT_ISSUER,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=_INVITE_TTL_DAYS)).timestamp()),
    }
    return jwt.encode(payload, get_settings().SECRET_KEY.get_secret_value(), algorithm="HS256")


def _decode_guest_invite(token: str) -> tuple[uuid.UUID, str]:
    try:
        claims = jwt.decode(
            token,
            get_settings().SECRET_KEY.get_secret_value(),
            algorithms=["HS256"],
            audience=_INVITE_AUD,
            issuer=get_settings().JWT_ISSUER,
        )
        org_id = uuid.UUID(str(claims["org_id"]))
        room_id = str(claims["room_id"]).strip().lower()
        if not room_id:
            raise ValueError("missing room_id")
        return org_id, room_id
    except Exception as exc:  # noqa: BLE001
        raise UnauthorizedError("Invalid or expired guest invitation link") from exc


class RoomGuestService:
    """Handles fixed-room guest invites and Admin / Manager / Team Lead access approvals."""

    @staticmethod
    def create_invite(db: Session, user: User, room_id: str) -> GuestInviteCreateResponse:
        if user.role not in _ROOM_APPROVERS:
            raise ForbiddenError("Only Admins, Managers, or Team Leads can create guest room invites")
        clean_id, room_name, _, _ = _zone_meta(room_id)
        org = db.get(Organization, user.organization_id)
        org_name = org.name if org else "Virtual Office"
        token = _sign_guest_invite(user.organization_id, clean_id)
        return GuestInviteCreateResponse(
            token=token,
            room_id=clean_id,
            room_name=room_name,
            organization_name=org_name,
        )

    @staticmethod
    def validate_invite(db: Session, token: str) -> GuestInviteValidateResponse:
        org_id, raw_room = _decode_guest_invite(token)
        org = db.get(Organization, org_id)
        if org is None or not org.is_active:
            raise NotFoundError("Guest invitation is no longer active")
        clean_id, room_name, _, _ = _zone_meta(raw_room)
        return GuestInviteValidateResponse(
            valid=True,
            organization_name=org.name,
            room_id=clean_id,
            room_name=room_name,
        )

    @staticmethod
    def join_via_invite(db: Session, token: str, guest_name: str) -> GuestInviteJoinResponse:
        org_id, raw_room = _decode_guest_invite(token)
        org = db.get(Organization, org_id)
        if org is None or not org.is_active:
            raise NotFoundError("Guest invitation is no longer active")

        clean_name = guest_name.strip()
        if not clean_name:
            raise BusinessRuleError("Please enter your name to join as a guest")

        clean_room, room_name, sx, sy = _zone_meta(raw_room)
        now = clock.utcnow()

        guest_user = User(
            organization_id=org.id,
            email=f"guest_{uuid.uuid4().hex[:10]}@guest.trackora.local",
            full_name=clean_name,
            role=UserRole.GUEST,
            is_active=True,
            email_verified_at=now,
        )
        db.add(guest_user)
        db.flush()

        grant = GuestAccessGrant(
            organization_id=org.id,
            user_id=guest_user.id,
            guest_name=clean_name,
            access_mode="specific_room",
            allowed_rooms=[clean_room],
        )
        db.add(grant)

        pres = Presence(
            organization_id=org.id,
            user_id=guest_user.id,
            status=PresenceStatus.ONLINE,
            current_desk=room_name,
            x=sx,
            y=sy,
            is_camera_on=False,
            is_muted=True,
            desk_entered_at=now,
            office_heartbeat_at=now,
            updated_at=now,
        )
        db.add(pres)
        db.flush()

        pair = AuthService(db)._issue_tokens(guest_user)  # noqa: SLF001
        db.commit()

        return GuestInviteJoinResponse(
            access_token=pair.access_token,
            refresh_token=pair.refresh_token,
            expires_in=pair.expires_in,
            refresh_expires_in=pair.refresh_expires_in,
            room_id=clean_room,
            room_name=room_name,
        )

    @staticmethod
    def _ensure_grant(db: Session, user: User) -> GuestAccessGrant:
        grant = db.scalar(
            select(GuestAccessGrant).where(
                GuestAccessGrant.organization_id == user.organization_id,
                GuestAccessGrant.user_id == user.id,
            )
        )
        if grant is None:
            grant = GuestAccessGrant(
                organization_id=user.organization_id,
                user_id=user.id,
                guest_name=(user.full_name or "").strip() or user.email,
                access_mode="specific_room",
                allowed_rooms=["reception"],
            )
            db.add(grant)
            db.commit()
            db.refresh(grant)
        return grant

    @classmethod
    def get_status(cls, db: Session, user: User) -> GuestAccessStatusResponse:
        if user.role != UserRole.GUEST:
            return GuestAccessStatusResponse(
                role=user.role.value,
                is_guest=False,
                access_mode="all_offices",
                allowed_rooms=[],
                latest_request=None,
            )
        grant = cls._ensure_grant(db, user)
        latest = db.scalar(
            select(GuestRoomAccessRequest)
            .where(
                GuestRoomAccessRequest.organization_id == user.organization_id,
                GuestRoomAccessRequest.guest_user_id == user.id,
            )
            .order_by(GuestRoomAccessRequest.updated_at.desc())
        )
        return GuestAccessStatusResponse(
            role=user.role.value,
            is_guest=True,
            access_mode=grant.access_mode,
            allowed_rooms=list(grant.allowed_rooms or []),
            latest_request=_serialize_request(latest) if latest else None,
        )

    @classmethod
    def request_room_access(
        cls, db: Session, user: User, room_id: str, room_name: str
    ) -> GuestRoomAccessRequestResponse:
        clean_id, pretty_name, _, _ = _zone_meta(room_id)
        display_room = room_name.strip() or pretty_name
        now = clock.utcnow()

        if user.role != UserRole.GUEST:
            return GuestRoomAccessRequestResponse(
                id=uuid.uuid4(),
                guest_user_id=user.id,
                guest_name=(user.full_name or "").strip() or user.email,
                requested_room=clean_id,
                requested_room_name=display_room,
                status="approved_all",
                created_at=now,
            )

        grant = cls._ensure_grant(db, user)
        allowed = list(grant.allowed_rooms or [])
        if grant.access_mode == "all_offices" or clean_id in allowed or clean_id == "reception":
            return GuestRoomAccessRequestResponse(
                id=uuid.uuid4(),
                guest_user_id=user.id,
                guest_name=grant.guest_name or user.full_name or user.email,
                requested_room=clean_id,
                requested_room_name=display_room,
                status="approved_all" if grant.access_mode == "all_offices" else "approved_room",
                created_at=now,
            )

        guest_name = grant.guest_name or (user.full_name or "").strip() or user.email
        req = db.scalar(
            select(GuestRoomAccessRequest).where(
                GuestRoomAccessRequest.organization_id == user.organization_id,
                GuestRoomAccessRequest.guest_user_id == user.id,
                GuestRoomAccessRequest.requested_room == clean_id,
            )
        )
        if req is None:
            req = GuestRoomAccessRequest(
                organization_id=user.organization_id,
                guest_user_id=user.id,
                guest_name=guest_name,
                requested_room=clean_id,
                requested_room_name=display_room,
                status="pending",
            )
            db.add(req)
        elif req.status != "pending":
            req.status = "pending"
            req.guest_name = guest_name
            req.requested_room_name = display_room
            req.responded_by_user_id = None
            req.responded_at = None

        db.commit()
        db.refresh(req)
        return _serialize_request(req)

    @staticmethod
    def list_pending(db: Session, user: User) -> list[GuestRoomAccessRequestResponse]:
        if user.role not in _ROOM_APPROVERS:
            return []
        rows = db.scalars(
            select(GuestRoomAccessRequest)
            .where(
                GuestRoomAccessRequest.organization_id == user.organization_id,
                GuestRoomAccessRequest.status == "pending",
            )
            .order_by(GuestRoomAccessRequest.created_at.desc())
        ).all()
        return [_serialize_request(r) for r in rows]

    @classmethod
    def respond(
        cls, db: Session, user: User, request_id: uuid.UUID, action: str
    ) -> GuestAccessRespondResponse:
        if user.role not in _ROOM_APPROVERS:
            raise ForbiddenError("Only Admins, Managers, or Team Leads can respond to guest room requests")

        req = db.scalar(
            select(GuestRoomAccessRequest).where(
                GuestRoomAccessRequest.organization_id == user.organization_id,
                GuestRoomAccessRequest.id == request_id,
            )
        )
        if req is None:
            raise NotFoundError("Guest access request not found")

        grant = db.scalar(
            select(GuestAccessGrant).where(
                GuestAccessGrant.organization_id == user.organization_id,
                GuestAccessGrant.user_id == req.guest_user_id,
            )
        )
        if grant is None:
            grant = GuestAccessGrant(
                organization_id=user.organization_id,
                user_id=req.guest_user_id,
                guest_name=req.guest_name,
                access_mode="specific_room",
                allowed_rooms=["reception"],
            )
            db.add(grant)

        if action == "approve_room":
            req.status = "approved_room"
            current = list(grant.allowed_rooms or [])
            if req.requested_room not in current:
                current.append(req.requested_room)
            grant.allowed_rooms = current
        elif action == "approve_all":
            req.status = "approved_all"
            grant.access_mode = "all_offices"
        elif action == "reject":
            req.status = "rejected"
        else:
            raise BusinessRuleError("Invalid action; expected approve_room, approve_all, or reject")

        req.responded_by_user_id = user.id
        req.responded_at = clock.utcnow()
        db.commit()

        return GuestAccessRespondResponse(
            status=req.status,
            action=action,
            guest_name=req.guest_name,
            requested_room=req.requested_room,
            requested_room_name=req.requested_room_name,
            access_mode=grant.access_mode,
            allowed_rooms=list(grant.allowed_rooms or []),
        )
