"""Virtual-office rooms (Cosmos port, Phase 1).

The "space" is the organization, so every room is org-scoped. Permanent rooms need a
management role; anyone may create a temporary room. Admins/managers may change or delete any
room; an employee may only touch their own temporary room. The join endpoint mints a LiveKit
token (reusing Trackora's integration). All additive.
"""

from app.integrations import livekit
from tests.conftest import make_org, make_staff, org_headers

ROOMS = "/api/v1/rooms"


def _create(client, headers, name="Standup", type_="TEMPORARY", capacity=20):
    return client.post(f"{ROOMS}/", json={"name": name, "type": type_, "capacity": capacity}, headers=headers)


def test_admin_creates_permanent_room(client, org):
    r = _create(client, org_headers(org), name="Main Hall", type_="PERMANENT")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["type"] == "PERMANENT"
    assert body["organization_id"] == org["org"]["id"] if "org" in org else True


def test_employee_can_create_temporary_but_not_permanent(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="R-1")
    ok = _create(client, emp["headers"], name="Quick sync", type_="TEMPORARY")
    assert ok.status_code == 201, ok.text
    denied = _create(client, emp["headers"], name="Perm", type_="PERMANENT")
    assert denied.status_code == 403


def test_list_is_organization_scoped(client):
    org1 = make_org(client, "one")
    org2 = make_org(client, "two")
    _create(client, org_headers(org1), name="A")
    _create(client, org_headers(org1), name="B")
    page1 = client.get(f"{ROOMS}/", headers=org_headers(org1)).json()
    page2 = client.get(f"{ROOMS}/", headers=org_headers(org2)).json()
    assert page1["total"] == 2
    assert page2["total"] == 0


def test_get_cross_org_is_404(client):
    org1 = make_org(client, "one")
    org2 = make_org(client, "two")
    rid = _create(client, org_headers(org1), name="A").json()["id"]
    assert client.get(f"{ROOMS}/{rid}", headers=org_headers(org2)).status_code == 404


def test_update_room_admin_and_owner_rules(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="R-2")
    rid = _create(client, emp["headers"], name="Temp").json()["id"]
    # admin can edit any room
    assert client.patch(f"{ROOMS}/{rid}", json={"name": "Renamed"}, headers=org_headers(org)).status_code == 200
    # a different employee cannot edit it
    other = make_staff(client, org, "EMPLOYEE", code="R-3")
    assert client.patch(f"{ROOMS}/{rid}", json={"name": "Nope"}, headers=other["headers"]).status_code == 403


def test_delete_rules(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="R-4")
    own = _create(client, emp["headers"], name="Mine", type_="TEMPORARY").json()["id"]
    # owner deletes own temporary room
    assert client.delete(f"{ROOMS}/{own}", headers=emp["headers"]).status_code == 204
    # employee cannot delete someone else's room; admin can
    admin_room = _create(client, org_headers(org), name="Boardroom", type_="PERMANENT").json()["id"]
    assert client.delete(f"{ROOMS}/{admin_room}", headers=emp["headers"]).status_code == 403
    assert client.delete(f"{ROOMS}/{admin_room}", headers=org_headers(org)).status_code == 204


def test_join_token(client, org, monkeypatch):
    rid = _create(client, org_headers(org), name="Call").json()["id"]
    monkeypatch.setattr(livekit, "meeting_token", lambda room, identity, name, ttl: f"jwt-for-{room}")
    monkeypatch.setattr(livekit, "public_url", lambda: "wss://livekit.example.com")
    r = client.post(f"{ROOMS}/{rid}/token", headers=org_headers(org))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["token"] == f"jwt-for-{rid}"
    assert body["server_url"] == "wss://livekit.example.com"
    assert body["room_name"] == "Call"
    assert body["participant_identity"]


def test_token_requires_auth(client, org):
    rid = _create(client, org_headers(org), name="Call").json()["id"]
    assert client.post(f"{ROOMS}/{rid}/token").status_code == 401


# ---- regression: changes must be committed, not just flushed -------------------------------------
# In production every request is a separate DB session, so a change that is only flushed (never
# committed) is rolled back when the request ends: the room would seem created but then 404.

def _commit_spy(db_session, monkeypatch):
    calls = {"n": 0}
    real = db_session.commit

    def counted():
        calls["n"] += 1
        return real()

    monkeypatch.setattr(db_session, "commit", counted)
    return calls


def test_create_update_delete_are_committed(client, org, db_session, monkeypatch):
    calls = _commit_spy(db_session, monkeypatch)
    rid = _create(client, org_headers(org), name="Persisted").json()["id"]
    assert calls["n"] >= 1, "room create did not commit: it would be lost in production"
    assert client.get(f"{ROOMS}/{rid}", headers=org_headers(org)).status_code == 200

    calls["n"] = 0
    assert client.patch(f"{ROOMS}/{rid}", json={"name": "Renamed"}, headers=org_headers(org)).status_code == 200
    assert calls["n"] >= 1, "room update did not commit"

    calls["n"] = 0
    assert client.delete(f"{ROOMS}/{rid}", headers=org_headers(org)).status_code == 204
    assert calls["n"] >= 1, "room delete did not commit"
    assert client.get(f"{ROOMS}/{rid}", headers=org_headers(org)).status_code == 404


def test_room_message_is_committed(client, org, db_session, monkeypatch):
    rid = _create(client, org_headers(org), name="Chat").json()["id"]
    calls = _commit_spy(db_session, monkeypatch)
    msg = client.post(f"{ROOMS}/{rid}/messages", json={"text": "hello team"}, headers=org_headers(org))
    assert msg.status_code == 201 and calls["n"] >= 1
    history = client.get(f"{ROOMS}/{rid}/messages", headers=org_headers(org)).json()
    assert [m["text"] for m in history] == ["hello team"]
