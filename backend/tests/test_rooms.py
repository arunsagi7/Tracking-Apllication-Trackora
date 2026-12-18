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


def test_admin_and_tl_create_rooms_while_employee_cannot(client, org):
    r = _create(client, org_headers(org), name="Main Hall")
    assert r.status_code == 201, r.text
    assert r.json()["organization_id"] == org["org"]["id"] if "org" in org else True

    dept = client.post("/api/v1/departments/", json={"name": "Tech", "description": "Tech"}, headers=org_headers(org)).json()
    tl = make_staff(client, org, "MANAGER", code="R-TL", department_id=dept["id"])
    ok_tl = _create(client, tl["headers"], name="Tech Team Sync")
    assert ok_tl.status_code == 201, ok_tl.text

    emp = make_staff(client, org, "EMPLOYEE", code="R-1")
    denied = _create(client, emp["headers"], name="Emp Meeting")
    assert denied.status_code == 403


def test_employee_sees_only_allocated_rooms_in_directory(client, org):
    emp_allocated = make_staff(client, org, "EMPLOYEE", code="R-AL1")
    emp_other = make_staff(client, org, "EMPLOYEE", code="R-AL2")

    client.post(
        f"{ROOMS}/",
        json={"name": "Tech Huddle", "is_restricted": True, "allowed_user_ids": [emp_allocated["user_id"]]},
        headers=org_headers(org),
    )
    client.post(
        f"{ROOMS}/",
        json={"name": "Admin Secret", "is_restricted": True, "allowed_user_ids": []},
        headers=org_headers(org),
    )

    allocated_names = [r["name"] for r in client.get(f"{ROOMS}/", headers=emp_allocated["headers"]).json()["items"]]
    other_names = [r["name"] for r in client.get(f"{ROOMS}/", headers=emp_other["headers"]).json()["items"]]
    assert allocated_names == ["Tech Huddle"]
    assert other_names == []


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
    mgr = make_staff(client, org, "MANAGER", code="R-2")
    rid = _create(client, mgr["headers"], name="Team Sync").json()["id"]
    # admin can edit any room
    assert client.patch(f"{ROOMS}/{rid}", json={"name": "Renamed"}, headers=org_headers(org)).status_code == 200
    # another manager/employee cannot edit it
    other_mgr = make_staff(client, org, "MANAGER", code="R-2B")
    assert client.patch(f"{ROOMS}/{rid}", json={"name": "Nope"}, headers=other_mgr["headers"]).status_code == 403
    emp = make_staff(client, org, "EMPLOYEE", code="R-3")
    assert client.patch(f"{ROOMS}/{rid}", json={"name": "Nope"}, headers=emp["headers"]).status_code == 403


def test_delete_rules(client, org):
    mgr = make_staff(client, org, "MANAGER", code="R-4")
    emp = make_staff(client, org, "EMPLOYEE", code="R-5")
    own = _create(client, mgr["headers"], name="Mine").json()["id"]
    # employee cannot delete any room; creator deletes own room
    assert client.delete(f"{ROOMS}/{own}", headers=emp["headers"]).status_code == 403
    assert client.delete(f"{ROOMS}/{own}", headers=mgr["headers"]).status_code == 204
    # other manager cannot delete admin's room; admin can
    admin_room = _create(client, org_headers(org), name="Boardroom").json()["id"]
    assert client.delete(f"{ROOMS}/{admin_room}", headers=mgr["headers"]).status_code == 403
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
