"""Participant moderation (Cosmos port): mute / remove via LiveKit admin, role-gated."""

from app.services import room_service as rs
from tests.conftest import make_staff, org_headers

ROOMS = "/api/v1/rooms"


def _room(client, headers, name="Call"):
    return client.post(f"{ROOMS}/", json={"name": name, "type": "TEMPORARY", "capacity": 20}, headers=headers).json()["id"]


def test_admin_can_remove_and_mute(client, org, monkeypatch):
    removed, muted = [], []
    monkeypatch.setattr(rs.livekit, "remove_participant", lambda room, identity: removed.append((room, identity)) or True)
    monkeypatch.setattr(rs.livekit, "mute_track", lambda room, identity, sid, m=True: muted.append((room, identity, sid)) or True)
    rid = _room(client, org_headers(org))
    r1 = client.post(f"{ROOMS}/{rid}/participants/user-123/remove", headers=org_headers(org))
    assert r1.status_code == 200, r1.text
    assert r1.json()["action"] == "remove" and r1.json()["ok"] is True
    r2 = client.post(f"{ROOMS}/{rid}/participants/user-123/mute", json={"track_sid": "TR_abc"}, headers=org_headers(org))
    assert r2.status_code == 200, r2.text
    assert muted == [(rid, "user-123", "TR_abc")]


def test_unknown_action_rejected(client, org):
    rid = _room(client, org_headers(org))
    assert client.post(f"{ROOMS}/{rid}/participants/x/frobnicate", headers=org_headers(org)).status_code == 422


def test_non_moderator_forbidden(client, org, monkeypatch):
    monkeypatch.setattr(rs.livekit, "remove_participant", lambda room, identity: True)
    other = make_staff(client, org, "EMPLOYEE", code="M-1")
    rid = _room(client, org_headers(org))  # created by admin
    assert client.post(f"{ROOMS}/{rid}/participants/x/remove", headers=other["headers"]).status_code == 403


def test_creator_can_moderate_own_room(client, org, monkeypatch):
    monkeypatch.setattr(rs.livekit, "remove_participant", lambda room, identity: True)
    mgr = make_staff(client, org, "MANAGER", code="M-2")
    emp = make_staff(client, org, "EMPLOYEE", code="M-3")
    rid = _room(client, mgr["headers"])
    assert client.post(f"{ROOMS}/{rid}/participants/x/remove", headers=emp["headers"]).status_code == 403
    assert client.post(f"{ROOMS}/{rid}/participants/x/remove", headers=mgr["headers"]).status_code == 200
