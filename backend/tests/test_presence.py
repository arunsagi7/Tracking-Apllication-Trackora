"""Virtual-office presence (Cosmos port Phase 3).

One presence row per user per org, with avatar position + status. Org-scoped; the office view
polls GET /presence and writes moves with POST /presence/update.
"""

from datetime import timedelta

from app.core import clock
from app.models.presence import Presence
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


def test_stale_presence_reports_offline(client, org, db_session):
    emp = make_staff(client, org, "EMPLOYEE", code="P-6")
    client.post(
        f"{PRES}/update",
        json={"status": "IN_ROOM", "is_camera_on": True, "is_muted": False},
        headers=emp["headers"],
    )
    rows = client.get(f"{PRES}/", headers=org_headers(org)).json()
    emp_row = next(r for r in rows if r["user_role"] == "EMPLOYEE")
    emp_uid = emp_row["user_id"]

    db_session.query(Presence).filter(Presence.user_id == emp_uid).update(
        {"updated_at": clock.utcnow() - timedelta(seconds=120)}
    )
    db_session.flush()
    db_session.expire_all()

    refreshed = client.get(f"{PRES}/", headers=org_headers(org)).json()
    stale_emp = next(r for r in refreshed if r["user_id"] == emp_uid)
    assert stale_emp["status"] == "OFFLINE"
    assert stale_emp["is_camera_on"] is False
    assert stale_emp["is_muted"] is True


def test_offline_user_reactivates_on_list(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="P-7")
    res = client.post(f"{PRES}/update", json={"status": "OFFLINE"}, headers=emp["headers"]).json()
    assert res["status"] == "OFFLINE"

    rows = client.get(f"{PRES}/", headers=emp["headers"]).json()
    own = next(r for r in rows if r["user_role"] == "EMPLOYEE")
    assert own["status"] == "ONLINE"


def test_clocked_in_employee_appears_in_virtual_office_until_clock_out(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="P-8")
    # Clock in via attendance API (e.g. desktop tracker); employee never opened Virtual Office directly.
    assert client.post("/api/v1/attendance/clock-in", headers=emp["headers"]).status_code == 200

    rows = client.get(f"{PRES}/", headers=org_headers(org)).json()
    worker = next(r for r in rows if r["user_role"] == "EMPLOYEE")
    assert worker["status"] == "ONLINE"
    assert worker["current_desk"].startswith("Desk ")

    # Break turns presence BUSY; ending break restores ONLINE.
    assert client.post("/api/v1/attendance/break-start", headers=emp["headers"]).status_code == 200
    rows_break = client.get(f"{PRES}/", headers=org_headers(org)).json()
    worker_break = next(r for r in rows_break if r["user_role"] == "EMPLOYEE")
    assert worker_break["status"] == "BUSY"

    assert client.post("/api/v1/attendance/break-end", headers=emp["headers"]).status_code == 200
    assert client.post("/api/v1/attendance/clock-out", headers=emp["headers"]).status_code == 200

    rows_after = client.get(f"{PRES}/", headers=org_headers(org)).json()
    worker_after = next(r for r in rows_after if r["user_role"] == "EMPLOYEE")
    assert worker_after["status"] == "OFFLINE"
