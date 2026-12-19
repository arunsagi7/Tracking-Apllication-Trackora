"""Scheduled/Team Meeting room member assignment & Ask-to-Join (Knock) permissions."""

from datetime import datetime, timedelta, timezone

from app.integrations import livekit
from tests.conftest import make_staff, org_headers

ROOMS = "/api/v1/rooms"


def test_assigned_members_join_directly_while_unassigned_must_ask_creator(client, org, monkeypatch):
    monkeypatch.setattr(livekit, "meeting_token", lambda room, identity, name, ttl: f"jwt-for-{identity}")
    monkeypatch.setattr(livekit, "public_url", lambda: "wss://livekit.example.com")

    tl = make_staff(client, org, "MANAGER", code="TM-TL")
    tech1 = make_staff(client, org, "EMPLOYEE", code="TM-T1")
    sales1 = make_staff(client, org, "EMPLOYEE", code="TM-S1")
    other_tl = make_staff(client, org, "MANAGER", code="TM-OTL")

    # TL creates a restricted scheduled meeting for Tech Team assigning tech1
    future_sched = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    create_res = client.post(
        f"{ROOMS}/",
        json={
            "name": "Tech Team Weekly",
            "description": "Tech sprint review",
            "scheduled_at": future_sched,
            "allowed_user_ids": [tech1["user_id"]],
        },
        headers=tl["headers"],
    )
    assert create_res.status_code == 201, create_res.text
    room = create_res.json()
    rid = room["id"]
    assert room["is_restricted"] is True
    assert [m["user_id"] for m in room["allowed_members"]] == [tech1["user_id"]]
    assert room["can_join_directly"] is True

    # Assigned member sees can_join_directly=True and gets LiveKit token directly
    tech_view = client.get(f"{ROOMS}/{rid}", headers=tech1["headers"]).json()
    assert tech_view["can_join_directly"] is True
    assert client.post(f"{ROOMS}/{rid}/token", headers=tech1["headers"]).status_code == 200
    assert client.post(f"{ROOMS}/{rid}/messages", json={"text": "Ready"}, headers=tech1["headers"]).status_code == 201

    # Unassigned member (sales1) sees can_join_directly=False and is blocked from token & chat
    sales_view = client.get(f"{ROOMS}/{rid}", headers=sales1["headers"]).json()
    assert sales_view["can_join_directly"] is False
    assert client.post(f"{ROOMS}/{rid}/token", headers=sales1["headers"]).status_code == 403
    assert client.get(f"{ROOMS}/{rid}/messages", headers=sales1["headers"]).status_code == 403

    # Unassigned member asks to join (knock)
    req_res = client.post(f"{ROOMS}/{rid}/join-requests", headers=sales1["headers"])
    assert req_res.status_code == 201, req_res.text
    req_id = req_res.json()["id"]
    assert req_res.json()["status"] == "PENDING"

    # Idempotent repeat returns same PENDING request
    req_dup = client.post(f"{ROOMS}/{rid}/join-requests", headers=sales1["headers"])
    assert req_dup.status_code == 201
    assert req_dup.json()["id"] == req_id

    # Only the room creator receives incoming join requests
    tl_incoming = client.get(f"{ROOMS}/join-requests/incoming", headers=tl["headers"]).json()
    assert len(tl_incoming) == 1
    assert tl_incoming[0]["id"] == req_id

    assert client.get(f"{ROOMS}/join-requests/incoming", headers=other_tl["headers"]).json() == []
    assert client.get(f"{ROOMS}/join-requests/incoming", headers=tech1["headers"]).json() == []

    # Non-creator (even another TL or assigned teammate) cannot approve/decline
    assert (
        client.post(f"{ROOMS}/join-requests/{req_id}/respond", json={"action": "approve"}, headers=other_tl["headers"]).status_code
        == 403
    )
    assert (
        client.post(f"{ROOMS}/join-requests/{req_id}/respond", json={"action": "approve"}, headers=tech1["headers"]).status_code
        == 403
    )

    # Creator approves -> sales1 gets join permission and LiveKit token now works
    app_res = client.post(
        f"{ROOMS}/join-requests/{req_id}/respond",
        json={"action": "approve"},
        headers=tl["headers"],
    )
    assert app_res.status_code == 200, app_res.text
    assert app_res.json()["status"] == "APPROVED"

    status_after = client.get(f"{ROOMS}/{rid}/join-requests/status", headers=sales1["headers"]).json()
    assert status_after["can_join"] is True
    assert client.post(f"{ROOMS}/{rid}/token", headers=sales1["headers"]).status_code == 200


def test_creator_can_decline_unassigned_join_request_and_open_room_stays_open(client, org, monkeypatch):
    monkeypatch.setattr(livekit, "meeting_token", lambda room, identity, name, ttl: f"jwt-for-{identity}")
    monkeypatch.setattr(livekit, "public_url", lambda: "wss://livekit.example.com")

    tl = make_staff(client, org, "MANAGER", code="DC-TL")
    outsider = make_staff(client, org, "EMPLOYEE", code="DC-OUT")

    restricted = client.post(
        f"{ROOMS}/",
        json={"name": "Finance Confidential", "type": "TEMPORARY", "is_restricted": True, "allowed_user_ids": []},
        headers=tl["headers"],
    ).json()
    req_id = client.post(f"{ROOMS}/{restricted['id']}/join-requests", headers=outsider["headers"]).json()["id"]

    dec = client.post(f"{ROOMS}/join-requests/{req_id}/respond", json={"action": "decline"}, headers=tl["headers"])
    assert dec.status_code == 200
    assert dec.json()["status"] == "DECLINED"
    assert client.post(f"{ROOMS}/{restricted['id']}/token", headers=outsider["headers"]).status_code == 403

    # Open room (no restrictions) allows any employee immediately
    open_room = client.post(
        f"{ROOMS}/",
        json={"name": "Townhall", "type": "PERMANENT", "allowed_user_ids": []},
        headers=org_headers(org),
    ).json()
    assert open_room["is_restricted"] is False
    assert client.post(f"{ROOMS}/{open_room['id']}/token", headers=outsider["headers"]).status_code == 200
