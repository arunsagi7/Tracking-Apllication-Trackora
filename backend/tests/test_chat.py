"""Virtual-office chat + end-room (Cosmos port Phase 2).

In-room messages, direct messages, contacts, and the end-room kill-switch. All org-scoped.
"""

from app.integrations import livekit
from app.services import room_service as room_service_module
from tests.conftest import make_org, make_staff, org_headers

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
    emp = make_staff(client, org, "EMPLOYEE", code="E-1")
    other = make_staff(client, org, "EMPLOYEE", code="E-2")
    rid = _room(client, emp["headers"])
    # a different employee cannot end it
    assert client.post(f"{ROOMS}/{rid}/end", headers=other["headers"]).status_code == 403
    # the creator can
    assert client.post(f"{ROOMS}/{rid}/end", headers=emp["headers"]).status_code == 200
    # an admin can end any room
    rid2 = _room(client, org_headers(org))
    assert client.post(f"{ROOMS}/{rid2}/end", headers=org_headers(org)).status_code == 200
    assert len(calls) == 2
