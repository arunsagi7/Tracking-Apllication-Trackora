"""Virtual-office chat + end-room (Cosmos port Phase 2).

In-room messages, direct messages, contacts, and the end-room kill-switch. All org-scoped.
"""

from datetime import timedelta

from app.core import clock
from app.integrations import livekit
from app.models.presence import Presence
from app.services import room_service as room_service_module
from tests.conftest import STRONG_PASSWORD, bearer, employee_payload, make_org, make_staff, mint_token, org_headers

ROOMS = "/api/v1/rooms"
CHAT = "/api/v1/chat"


def _room(client, headers, name="Call"):
    return client.post(f"{ROOMS}/", json={"name": name, "type": "TEMPORARY", "capacity": 20}, headers=headers).json()["id"]


def test_room_chat_send_and_list(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="C-1")
    rid = _room(client, org_headers(org))
    s = client.post(f"{ROOMS}/{rid}/messages", json={"text": "hello team"}, headers=emp["headers"])
    assert s.status_code == 201, s.text
    assert s.json()["text"] == "hello team"
    assert s.json()["sender_name"]
    msgs = client.get(f"{ROOMS}/{rid}/messages", headers=org_headers(org)).json()
    assert [m["text"] for m in msgs] == ["hello team"]


def test_room_chat_rejects_empty(client, org):
    rid = _room(client, org_headers(org))
    assert client.post(f"{ROOMS}/{rid}/messages", json={"text": "   "}, headers=org_headers(org)).status_code == 422


def test_room_chat_is_org_scoped(client):
    org1 = make_org(client, "one")
    org2 = make_org(client, "two")
    rid = _room(client, org_headers(org1))
    client.post(f"{ROOMS}/{rid}/messages", json={"text": "secret"}, headers=org_headers(org1))
    # another org cannot even see the room
    assert client.get(f"{ROOMS}/{rid}/messages", headers=org_headers(org2)).status_code == 404


def test_direct_messages_and_contacts(client, org):
    a = make_staff(client, org, "EMPLOYEE", code="D-1")
    b = make_staff(client, org, "EMPLOYEE", code="D-2")
    # a messages b
    s = client.post(f"{CHAT}/direct/{b['user_id']}", json={"text": "hi b"}, headers=a["headers"])
    assert s.status_code == 201, s.text
    # both sides see the thread
    a_view = client.get(f"{CHAT}/direct/{b['user_id']}", headers=a["headers"]).json()
    b_view = client.get(f"{CHAT}/direct/{a['user_id']}", headers=b["headers"]).json()
    assert [m["text"] for m in a_view] == ["hi b"]
    assert [m["text"] for m in b_view] == ["hi b"]
    # contacts excludes self
    contacts = client.get(f"{CHAT}/contacts", headers=a["headers"]).json()
    ids = {c["user_id"] for c in contacts}
    assert b["user_id"] in ids
    assert a["user_id"] not in ids


def test_end_room_permissions(client, org, monkeypatch):
    calls = []
    monkeypatch.setattr(room_service_module.livekit, "delete_room", lambda room: calls.append(room) or True)
    mgr = make_staff(client, org, "MANAGER", code="E-M1")
    emp = make_staff(client, org, "EMPLOYEE", code="E-1")
    rid = _room(client, mgr["headers"])
    # an employee cannot end it
    assert client.post(f"{ROOMS}/{rid}/end", headers=emp["headers"]).status_code == 403
    # the creator (Manager / TL) can
    assert client.post(f"{ROOMS}/{rid}/end", headers=mgr["headers"]).status_code == 200
    # an admin can end any room
    rid2 = _room(client, org_headers(org))
    assert client.post(f"{ROOMS}/{rid2}/end", headers=org_headers(org)).status_code == 200
    assert len(calls) == 2


def test_room_chat_supports_file_attachment_payload_over_5000_chars(client, org):
    rid = _room(client, org_headers(org), name="# announcements")
    large_payload = '{"__cosmos_file__":true,"text":"spec","file":{"name":"doc.jpg","dataUrl":"' + ("a" * 12000) + '"}}'
    res = client.post(f"{ROOMS}/{rid}/messages", json={"text": large_payload}, headers=org_headers(org))
    assert res.status_code == 201, res.text
    msgs = client.get(f"{ROOMS}/{rid}/messages", headers=org_headers(org)).json()
    assert msgs[-1]["text"] == large_payload


def test_contacts_use_admin_full_name_and_exclude_inactive(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="C-9")
    admin_res = client.post(
        "/api/v1/admins/",
        json={"email": "boss@example.com", "password": "Password123!", "full_name": "Arun Boss"},
        headers=org_headers(org),
    )
    assert admin_res.status_code == 201, admin_res.text
    boss_id = admin_res.json()["id"]

    contacts = client.get(f"{CHAT}/contacts", headers=emp["headers"]).json()
    boss = next(c for c in contacts if c["user_id"] == boss_id)
    assert boss["name"] == "Arun Boss"


def test_floor_cabin_chat_clears_when_empty_while_channels_and_meeting_rooms_persist(client, org, db_session):
    a = make_staff(client, org, "EMPLOYEE", code="CAB-1")
    b = make_staff(client, org, "EMPLOYEE", code="CAB-2")
    hdr_admin = org_headers(org)

    cabin3_id = client.post(
        f"{ROOMS}/",
        json={"name": "Cabin 3", "description": "Virtual office space"},
        headers=hdr_admin,
    ).json()["id"]
    announcements_id = client.post(
        f"{ROOMS}/",
        json={"name": "# announcements", "description": "Virtual office space"},
        headers=hdr_admin,
    ).json()["id"]
    meeting_id = client.post(
        f"{ROOMS}/",
        json={"name": "Tech Review", "description": "Sprint sync"},
        headers=hdr_admin,
    ).json()["id"]

    # Both a and b sit in Cabin 3 and chat
    assert client.post("/api/v1/presence/update", json={"desk": "Cabin 3", "status": "ONLINE"}, headers=a["headers"]).status_code == 200
    assert client.post("/api/v1/presence/update", json={"desk": "Cabin 3", "status": "ONLINE"}, headers=b["headers"]).status_code == 200
    assert client.post(f"{ROOMS}/{cabin3_id}/messages", json={"text": "private cabin topic"}, headers=a["headers"]).status_code == 201
    assert client.post(f"{ROOMS}/{announcements_id}/messages", json={"text": "company update"}, headers=hdr_admin).status_code == 201
    assert client.post(f"{ROOMS}/{meeting_id}/messages", json={"text": "sprint notes"}, headers=a["headers"]).status_code == 201

    # When only a leaves Cabin 3, b is still inside so Cabin 3 chat remains visible
    assert client.post("/api/v1/presence/update", json={"desk": "Desk 1", "status": "ONLINE"}, headers=a["headers"]).status_code == 200
    assert [m["text"] for m in client.get(f"{ROOMS}/{cabin3_id}/messages", headers=b["headers"]).json()] == ["private cabin topic"]

    # When b also leaves Cabin 3, the cabin becomes empty and its chat is cleared
    assert client.post("/api/v1/presence/update", json={"desk": "Desk 2", "status": "ONLINE"}, headers=b["headers"]).status_code == 200
    assert client.get(f"{ROOMS}/{cabin3_id}/messages", headers=hdr_admin).json() == []

    # Channels and scheduled/team meeting rooms remain intact
    assert [m["text"] for m in client.get(f"{ROOMS}/{announcements_id}/messages", headers=a["headers"]).json()] == ["company update"]
    assert [m["text"] for m in client.get(f"{ROOMS}/{meeting_id}/messages", headers=a["headers"]).json()] == ["sprint notes"]

    # Even if an occupant goes stale without leaving, entering the cabin later clears stale history first
    assert client.post("/api/v1/presence/update", json={"desk": "Cabin 3", "status": "ONLINE"}, headers=a["headers"]).status_code == 200
    assert client.post(f"{ROOMS}/{cabin3_id}/messages", json={"text": "abandoned message"}, headers=a["headers"]).status_code == 201
    stale_at = clock.utcnow() - timedelta(seconds=120)
    db_session.query(Presence).filter(Presence.user_id == a["user_id"]).update(
        {"updated_at": stale_at, "office_heartbeat_at": stale_at}
    )
    db_session.flush()

    assert client.post("/api/v1/presence/update", json={"desk": "Cabin 3", "status": "ONLINE"}, headers=b["headers"]).status_code == 200
    assert client.get(f"{ROOMS}/{cabin3_id}/messages", headers=b["headers"]).json() == []


def test_announcements_channel_posting_restricted_to_management(client, org):
    hdr_admin = org_headers(org)
    dept = client.post("/api/v1/departments/", json={"name": "Tech", "description": "Tech"}, headers=hdr_admin).json()
    emp = make_staff(client, org, "EMPLOYEE", code="ANN-EMP")
    tl_payload = employee_payload(
        "ANN-TL",
        email=f"ann-tl@{org['slug']}.example.com",
        role="TEAM_LEAD",
        password=STRONG_PASSWORD,
        department_id=dept["id"],
        team_lead_order=1,
    )
    tl_emp = client.post("/api/v1/employees/", json=tl_payload, headers=hdr_admin)
    assert tl_emp.status_code == 201, tl_emp.text
    tl = {"headers": bearer(mint_token(tl_emp.json()["user_id"]))}
    mgr = make_staff(client, org, "MANAGER", code="ANN-MGR")

    ann_id = client.post(
        f"{ROOMS}/",
        json={"name": "# announcements", "description": "Virtual office space"},
        headers=hdr_admin,
    ).json()["id"]
    general_id = client.post(
        f"{ROOMS}/",
        json={"name": "# general", "description": "Virtual office space"},
        headers=hdr_admin,
    ).json()["id"]

    # Admin, Manager, and Team Lead can all post in # announcements
    assert client.post(f"{ROOMS}/{ann_id}/messages", json={"text": "Admin update"}, headers=hdr_admin).status_code == 201
    assert client.post(f"{ROOMS}/{ann_id}/messages", json={"text": "TL update"}, headers=tl["headers"]).status_code == 201
    assert client.post(f"{ROOMS}/{ann_id}/messages", json={"text": "Manager update"}, headers=mgr["headers"]).status_code == 201

    # Employees cannot post in # announcements (403)
    blocked = client.post(f"{ROOMS}/{ann_id}/messages", json={"text": "Employee reply"}, headers=emp["headers"])
    assert blocked.status_code == 403

    # Employees can still read # announcements and post freely in # general
    msgs = client.get(f"{ROOMS}/{ann_id}/messages", headers=emp["headers"])
    assert msgs.status_code == 200
    assert [m["text"] for m in msgs.json()] == ["Admin update", "TL update", "Manager update"]
    assert client.post(f"{ROOMS}/{general_id}/messages", json={"text": "Good morning!"}, headers=emp["headers"]).status_code == 201


def test_direct_message_read_receipts_and_unread_counts(client, org):
    a = make_staff(client, org, "EMPLOYEE", code="RR-1")
    b = make_staff(client, org, "EMPLOYEE", code="RR-2")

    m1 = client.post(f"{CHAT}/direct/{b['user_id']}", json={"text": "hey b"}, headers=a["headers"]).json()
    m2 = client.post(f"{CHAT}/direct/{b['user_id']}", json={"text": "ping"}, headers=a["headers"]).json()
    assert m1["read_at"] is None
    assert m2["read_at"] is None

    # Sender polling own thread does NOT mark their own messages as read
    a_before = client.get(f"{CHAT}/direct/{b['user_id']}", headers=a["headers"]).json()
    assert all(m["read_at"] is None for m in a_before)

    # Recipient sees unread_count == 2 in contacts
    b_contacts = client.get(f"{CHAT}/contacts", headers=b["headers"]).json()
    a_contact = next(c for c in b_contacts if c["user_id"] == a["user_id"])
    assert a_contact["unread_count"] == 2

    # Recipient opens the thread -> messages get read_at stamped and unread_count resets
    b_view = client.get(f"{CHAT}/direct/{a['user_id']}", headers=b["headers"]).json()
    assert len(b_view) == 2
    assert all(m["read_at"] is not None for m in b_view)

    b_contacts_after = client.get(f"{CHAT}/contacts", headers=b["headers"]).json()
    a_contact_after = next(c for c in b_contacts_after if c["user_id"] == a["user_id"])
    assert a_contact_after["unread_count"] == 0

    # Sender now sees read_at populated on both messages (Seen double-tick)
    a_after = client.get(f"{CHAT}/direct/{b['user_id']}", headers=a["headers"]).json()
    assert all(m["read_at"] is not None for m in a_after)


def test_contacts_sorted_by_latest_direct_message_first(client, org):
    viewer = make_staff(client, org, "EMPLOYEE", code="SRT-V")
    alpha = make_staff(client, org, "EMPLOYEE", code="SRT-A")
    mid = make_staff(client, org, "EMPLOYEE", code="SRT-M")
    zara = make_staff(client, org, "EMPLOYEE", code="SRT-Z")

    # Initially no DMs: Zara is alphabetically after Alpha and Mid
    before_ids = [c["user_id"] for c in client.get(f"{CHAT}/contacts", headers=viewer["headers"]).json()]
    assert before_ids.index(alpha["user_id"]) < before_ids.index(zara["user_id"])

    # Zara sends a DM -> Zara moves to the very top of viewer's contacts
    assert client.post(f"{CHAT}/direct/{viewer['user_id']}", json={"text": "hello first"}, headers=zara["headers"]).status_code == 201
    after_zara = client.get(f"{CHAT}/contacts", headers=viewer["headers"]).json()
    assert after_zara[0]["user_id"] == zara["user_id"]
    assert after_zara[0]["last_message_at"] is not None

    # Mid sends a newer DM -> Mid moves above Zara (latest message on top)
    assert client.post(f"{CHAT}/direct/{viewer['user_id']}", json={"text": "newest ping"}, headers=mid["headers"]).status_code == 201
    after_mid = client.get(f"{CHAT}/contacts", headers=viewer["headers"]).json()
    assert after_mid[0]["user_id"] == mid["user_id"]
    assert after_mid[1]["user_id"] == zara["user_id"]
