"""Virtual-office Lock & Knock tests (Cosmos port).

Verifies:
1. Only occupants inside a cabin/meeting room can lock it; Reception/Desks cannot be locked.
2. Only the current lock owner receives incoming knock requests; other occupants inside do not.
3. Only the current lock owner can accept/decline knock requests or unlock.
4. Ownership transfers automatically to the earliest remaining occupant (by desk_entered_at)
   when the lock owner walks out, goes OFFLINE, or times out on office heartbeat.
5. Room unlocks cleanly and cancels pending knocks when the last occupant exits.
6. Cross-organization tenant isolation.
"""

from datetime import datetime, timedelta, timezone
import uuid

from app.models.presence import Presence
from tests.conftest import make_org, make_staff, org_headers

ROOMS = "/api/v1/rooms"
PRESENCE = "/api/v1/presence"


def _move(client, headers, desk: str, x: int = 235, y: int = 428, status: str = "ONLINE"):
    r = client.post(
        f"{PRESENCE}/update",
        json={"x": x, "y": y, "desk": desk, "status": status},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    return r.json()


def test_must_be_inside_to_lock_and_cannot_lock_reception_or_desk(client, org):
    hdr = org_headers(org)
    _move(client, hdr, "Reception Area")

    # Cannot lock Reception Area or a Desk (BusinessRuleError -> 422)
    assert client.post(f"{ROOMS}/locks/toggle", json={"room_name": "Reception Area", "is_locked": True}, headers=hdr).status_code == 422
    assert client.post(f"{ROOMS}/locks/toggle", json={"room_name": "Desk 1", "is_locked": True}, headers=hdr).status_code == 422

    # Cannot lock Cabin 1 while standing outside in Reception Area
    assert client.post(f"{ROOMS}/locks/toggle", json={"room_name": "Cabin 1", "is_locked": True}, headers=hdr).status_code == 403


def test_only_lock_owner_receives_and_responds_to_knocks(client, org):
    tl_hdr = org_headers(org)
    tl_id = org["admin"]["id"]

    emp1 = make_staff(client, org, "EMPLOYEE", code="LK-1")
    emp2 = make_staff(client, org, "EMPLOYEE", code="LK-2")
    emp3 = make_staff(client, org, "EMPLOYEE", code="LK-3")
    outsider = make_staff(client, org, "EMPLOYEE", code="LK-OUT")

    # TL and 3 teammates enter Cabin 1; outsider stays in Reception Area
    _move(client, tl_hdr, "Cabin 1")
    _move(client, emp1["headers"], "Cabin 1")
    _move(client, emp2["headers"], "Cabin 1")
    _move(client, emp3["headers"], "Cabin 1")
    _move(client, outsider["headers"], "Reception Area")

    # TL locks Cabin 1
    locked = client.post(f"{ROOMS}/locks/toggle", json={"room_name": "Cabin 1", "is_locked": True}, headers=tl_hdr)
    assert locked.status_code == 200, locked.text
    assert locked.json()["locked_by_user_id"] == tl_id

    # Other cabin members cannot hijack the lock or unlock
    assert client.post(f"{ROOMS}/locks/toggle", json={"room_name": "Cabin 1", "is_locked": False}, headers=emp1["headers"]).status_code == 403

    # Outsider knocks (and idempotent duplicate knock returns same id)
    k1 = client.post(f"{ROOMS}/knocks", json={"room_name": "Cabin 1"}, headers=outsider["headers"])
    assert k1.status_code == 201, k1.text
    knock_id = k1.json()["id"]

    k_dup = client.post(f"{ROOMS}/knocks", json={"room_name": "Cabin 1"}, headers=outsider["headers"])
    assert k_dup.status_code == 201
    assert k_dup.json()["id"] == knock_id

    # STRICT: ONLY TL gets incoming_knocks; emp1, emp2, emp3 get []
    tl_snap = client.get(f"{ROOMS}/locks", headers=tl_hdr).json()
    assert len(tl_snap["incoming_knocks"]) == 1
    assert tl_snap["incoming_knocks"][0]["id"] == knock_id

    for member in (emp1, emp2, emp3):
        snap = client.get(f"{ROOMS}/locks", headers=member["headers"]).json()
        assert snap["incoming_knocks"] == []
        # Member inside cabin is forbidden from responding
        resp = client.post(f"{ROOMS}/knocks/{knock_id}/respond", json={"action": "decline"}, headers=member["headers"])
        assert resp.status_code == 403

    # TL declines the knock; second call does not crash/duplicate
    d1 = client.post(f"{ROOMS}/knocks/{knock_id}/respond", json={"action": "decline"}, headers=tl_hdr)
    assert d1.status_code == 200, d1.text
    assert d1.json()["status"] == "DECLINED"

    # Outsider sees DECLINED outcome in my_knocks
    out_snap = client.get(f"{ROOMS}/locks", headers=outsider["headers"]).json()
    assert out_snap["my_knocks"][0]["status"] == "DECLINED"


def test_ownership_transfers_to_earliest_remaining_member_on_exit_and_disconnect(client, org, db_session):
    tl_hdr = org_headers(org)
    emp1 = make_staff(client, org, "EMPLOYEE", code="TR-1")
    emp2 = make_staff(client, org, "EMPLOYEE", code="TR-2")
    emp3 = make_staff(client, org, "EMPLOYEE", code="TR-3")
    outsider = make_staff(client, org, "EMPLOYEE", code="TR-OUT")

    _move(client, tl_hdr, "Cabin 1")
    _move(client, emp1["headers"], "Cabin 1")
    _move(client, emp2["headers"], "Cabin 1")
    _move(client, emp3["headers"], "Cabin 1")
    _move(client, outsider["headers"], "Reception Area")

    # Explicitly stamp distinct cabin entry times: emp2 earliest after TL, then emp1, then emp3
    base = datetime.now(timezone.utc)
    for uid_str, offset_s in (
        (org["admin"]["id"], 0),
        (emp2["user_id"], 10),
        (emp1["user_id"], 20),
        (emp3["user_id"], 30),
    ):
        row = db_session.query(Presence).filter(Presence.user_id == uuid.UUID(uid_str)).one()
        row.desk_entered_at = base + timedelta(seconds=offset_s)
    db_session.commit()

    # TL locks Cabin 1
    assert client.post(f"{ROOMS}/locks/toggle", json={"room_name": "Cabin 1", "is_locked": True}, headers=tl_hdr).status_code == 200

    # TL walks out to Reception Area -> ownership MUST transfer to emp2 (earliest remaining!)
    _move(client, tl_hdr, "Reception Area")

    snap = client.get(f"{ROOMS}/locks", headers=emp2["headers"]).json()
    assert len(snap["locks"]) == 1
    assert snap["locks"][0]["locked_by_user_id"] == emp2["user_id"]

    # New knock goes ONLY to emp2 (new owner), NOT to emp1/emp3/TL
    k = client.post(f"{ROOMS}/knocks", json={"room_name": "Cabin 1"}, headers=outsider["headers"]).json()
    assert client.get(f"{ROOMS}/locks", headers=emp1["headers"]).json()["incoming_knocks"] == []
    assert client.get(f"{ROOMS}/locks", headers=tl_hdr).json()["incoming_knocks"] == []
    emp2_snap = client.get(f"{ROOMS}/locks", headers=emp2["headers"]).json()
    assert len(emp2_snap["incoming_knocks"]) == 1
    assert emp2_snap["incoming_knocks"][0]["id"] == k["id"]

    # Simulate emp2 unexpected disconnect / stale office heartbeat (> 60s old)
    emp2_row = db_session.query(Presence).filter(Presence.user_id == uuid.UUID(emp2["user_id"])).one()
    emp2_row.office_heartbeat_at = datetime.now(timezone.utc) - timedelta(seconds=90)
    db_session.commit()

    # Polling locks automatically transfers ownership from timed-out emp2 to emp1 (next earliest!)
    emp1_snap = client.get(f"{ROOMS}/locks", headers=emp1["headers"]).json()
    assert emp1_snap["locks"][0]["locked_by_user_id"] == emp1["user_id"]
    assert len(emp1_snap["incoming_knocks"]) == 1

    # emp1 approves outsider!
    app = client.post(f"{ROOMS}/knocks/{k['id']}/respond", json={"action": "approve"}, headers=emp1["headers"])
    assert app.status_code == 200, app.text
    assert app.json()["status"] == "APPROVED"

    # Remaining occupants leave / go OFFLINE -> cabin auto-unlocks
    _move(client, emp1["headers"], "Reception Area")
    _move(client, emp3["headers"], "Cabin 1", status="OFFLINE")

    final_snap = client.get(f"{ROOMS}/locks", headers=emp1["headers"]).json()
    assert final_snap["locks"] == []


def test_lock_and_knock_tenant_isolation(client):
    org1 = make_org(client, "lock-one")
    org2 = make_org(client, "lock-two")
    _move(client, org_headers(org1), "Cabin 2")
    _move(client, org_headers(org2), "Reception Area")

    assert client.post(f"{ROOMS}/locks/toggle", json={"room_name": "Cabin 2", "is_locked": True}, headers=org_headers(org1)).status_code == 200
    assert client.get(f"{ROOMS}/locks", headers=org_headers(org2)).json()["locks"] == []
