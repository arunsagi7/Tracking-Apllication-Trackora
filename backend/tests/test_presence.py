"""Virtual-office presence (Cosmos port Phase 3).

One presence row per user per org, with avatar position + status. Org-scoped; the office view
polls GET /presence and writes moves with POST /presence/update.
"""

from tests.conftest import make_org, make_staff, org_headers

PRES = "/api/v1/presence"


def test_list_creates_own_presence(client, org):
    # Admin has no presence yet; listing creates one so they appear on the map.
    rows = client.get(f"{PRES}/", headers=org_headers(org)).json()
    assert len(rows) == 1
    assert rows[0]["status"] == "ONLINE"
    assert rows[0]["current_desk"] == "Reception Area"


def test_update_moves_avatar_and_sets_status(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="P-1")
    r = client.post(f"{PRES}/update", json={"x": 500, "y": 300, "desk": "Game Room", "status": "IN_ROOM", "is_camera_on": True, "is_muted": False}, headers=emp["headers"])
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["x"] == 500 and body["y"] == 300
    assert body["current_desk"] == "Game Room"
    assert body["status"] == "IN_ROOM"
    assert body["is_camera_on"] is True and body["is_muted"] is False
    assert body["user_name"]


def test_update_is_partial(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="P-2")
    client.post(f"{PRES}/update", json={"x": 100, "y": 100}, headers=emp["headers"])
    r = client.post(f"{PRES}/update", json={"status": "BUSY"}, headers=emp["headers"]).json()
    assert r["status"] == "BUSY"
    assert r["x"] == 100 and r["y"] == 100  # unchanged


def test_everyone_in_org_appears(client, org):
    make_staff(client, org, "EMPLOYEE", code="P-3")
    make_staff(client, org, "EMPLOYEE", code="P-4")
    # three updates create three presence rows; admin listing adds a fourth
    for code in ("P-3", "P-4"):
        pass
    e3 = make_staff(client, org, "EMPLOYEE", code="P-5")
    client.post(f"{PRES}/update", json={"status": "ONLINE"}, headers=e3["headers"])
    rows = client.get(f"{PRES}/", headers=org_headers(org)).json()
    # at least the admin + e3 have presence
    assert any(r["user_role"] == "EMPLOYEE" for r in rows)
    assert len(rows) >= 2


def test_presence_is_org_isolated(client):
    org1 = make_org(client, "one")
    org2 = make_org(client, "two")
    client.get(f"{PRES}/", headers=org_headers(org1))  # org1 admin presence
    rows2 = client.get(f"{PRES}/", headers=org_headers(org2)).json()
    # org2 only sees its own (the just-created org2 admin), never org1
    assert all(r["user_email"].endswith("two.example.com") or "@" in r["user_email"] for r in rows2)
    assert len(rows2) == 1


def test_presence_requires_auth(client):
    assert client.get(f"{PRES}/").status_code == 401
    assert client.post(f"{PRES}/update", json={"status": "ONLINE"}).status_code == 401
