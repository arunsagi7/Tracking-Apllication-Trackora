"""Minimal LiveKit helpers: signed join tokens and room deletion.

The API secret never leaves this module (and the server). A token only lets its holder join ONE room for a few
minutes with narrowly scoped rights:
* publisher (the employee's desktop app): publish a screen-share track only, subscribe to nothing;
* viewer (the administrator's browser): subscribe only, publish nothing.
Deleting the room is the server-side "kill switch": it disconnects everybody, whatever the clients do.
"""

import json
import logging
import urllib.request
import uuid
from datetime import timedelta

import jwt

from app.core import clock
from app.core.config import get_settings
from app.core.exceptions import AppError

log = logging.getLogger("trackora.livekit")


class LiveKitNotConfiguredError(AppError):
    status_code = 503
    code = "livekit_not_configured"


def _require() -> tuple[str, str, str]:
    s = get_settings()
    if not s.livekit_configured:
        raise LiveKitNotConfiguredError(
            "Live screen sharing is not configured on this server (LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET are missing)"
        )
    return s.LIVEKIT_URL or "", s.LIVEKIT_API_KEY or "", s.LIVEKIT_API_SECRET.get_secret_value()  # type: ignore[union-attr]


def _sign(identity: str, name: str, grants: dict, ttl_seconds: int) -> str:
    _, key, secret = _require()
    now = clock.utcnow()
    claims = {"iss": key, "sub": identity, "name": name, "nbf": int(now.timestamp()) - 5,
              "exp": int((now + timedelta(seconds=ttl_seconds)).timestamp()), "jti": uuid.uuid4().hex, "video": grants}
    return jwt.encode(claims, secret, algorithm="HS256")


def publisher_token(room: str, identity: str, name: str, ttl_seconds: int) -> str:
    return _sign(identity, name, {"room": room, "roomJoin": True, "canPublish": True, "canSubscribe": False,
                                  "canPublishData": False, "canPublishSources": ["screen_share"]}, ttl_seconds)


def viewer_token(room: str, identity: str, name: str, ttl_seconds: int) -> str:
    return _sign(identity, name, {"room": room, "roomJoin": True, "canPublish": False, "canSubscribe": True,
                                  "canPublishData": False}, ttl_seconds)


def meeting_token(room: str, identity: str, name: str, ttl_seconds: int) -> str:
    """Full participant: may publish (camera/mic/screen) and subscribe. For virtual-office rooms."""
    return _sign(identity, name, {"room": room, "roomJoin": True, "canPublish": True, "canSubscribe": True,
                                  "canPublishData": True}, ttl_seconds)


def public_url() -> str:
    return _require()[0]


def _room_admin_token(room: str, ttl_seconds: int = 60) -> str:
    return _sign("trackora-server", "trackora-server", {"roomAdmin": True, "room": room}, ttl_seconds)


def _room_service(method: str, payload: dict, room: str) -> bool:
    """Best-effort call to the LiveKit RoomService Twirp API. Never raises."""
    try:
        url, _, _ = _require()
        token = _room_admin_token(room)
        http = url.replace("wss://", "https://", 1).replace("ws://", "http://", 1).rstrip("/")
        request = urllib.request.Request(
            f"{http}/twirp/livekit.RoomService/{method}", data=json.dumps(payload).encode(),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, method="POST",
        )
        with urllib.request.urlopen(request, timeout=5):  # noqa: S310 - URL from our own config
            return True
    except Exception as exc:  # noqa: BLE001 - moderation must not break the request
        log.warning("LiveKit %s failed for room %s: %s", method, room, type(exc).__name__)
        return False


def remove_participant(room: str, identity: str) -> bool:
    """Disconnect one participant from a room (moderation)."""
    return _room_service("RemoveParticipant", {"room": room, "identity": identity}, room)


def mute_track(room: str, identity: str, track_sid: str, muted: bool = True) -> bool:
    """Server-side mute of a participant's published track (moderation)."""
    return _room_service(
        "MutePublishedTrack", {"room": room, "identity": identity, "track_sid": track_sid, "muted": muted}, room
    )


def delete_room(room: str) -> bool:
    """Best effort: disconnect everyone in the room. Never raises (the database state is already final)."""
    try:
        url, _, _ = _require()
        token = _sign("trackora-server", "trackora-server", {"roomCreate": True, "room": room}, 60)
        http = url.replace("wss://", "https://", 1).replace("ws://", "http://", 1).rstrip("/")
        request = urllib.request.Request(
            f"{http}/twirp/livekit.RoomService/DeleteRoom", data=json.dumps({"room": room}).encode(),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, method="POST",
        )
        with urllib.request.urlopen(request, timeout=5):  # noqa: S310 - URL comes from our own configuration
            return True
    except Exception as exc:  # noqa: BLE001 - a LiveKit outage must not break clock-out or logout
        log.warning("Could not delete LiveKit room %s: %s", room, type(exc).__name__)
        return False
