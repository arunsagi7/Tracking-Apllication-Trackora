"""Virtual-office Option A Guest Access & Team Lead permission tests (Cosmos port)."""

from datetime import datetime, timedelta, timezone
import uuid

from app.core.security import hash_password
from app.models.enums import UserRole
from app.models.presence import Presence
from app.models.user import User
from tests.conftest import bearer, make_org, make_staff, mint_token, org_headers

ROOMS = "/api/v1/rooms"
PRESENCE = "/api/v1/presence"


def _make_user_with_role(db_session, org: dict, role: UserRole, email: str, full_name: str):
    user = User(
        organization_id=uuid.UUID(org["id"]),
        email=email,
        full_name=full_name,
        password_hash=hash_password("Tr!ckora-Test-Pass-42"),
        role=role,
        is_active=True,
        email_verified_at=datetime.now(timezone.utc),
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    tok = mint_token(str(user.id))
    return {"id": str(user.id), "headers": bearer(tok)}


def test_guest_invite_join_and_fixed_room_restriction(client, org, db_session):
    admin_hdr = org_headers(org)
    emp = make_staff(client, org, "EMPLOYEE", code="G-EMP")
    tl = _make_user_with_role(db_session, org, UserRole.TEAM_LEAD, f"tl@{org['slug']}.example.com", "Team Lead Yogesh")

    # Employee cannot create external guest invite; Admin & Team Lead can
    assert client.post(f"{ROOMS}/guest-invite", json={"room_id": "cabin-1"}, headers=emp["headers"]).status_code == 403
    inv = client.post(f"{ROOMS}/guest-invite", json={"room_id": "cabin-1"}, headers=tl["headers"])
    assert inv.status_code == 200, inv.text
    token = inv.json()["token"]
    assert inv.json()["room_id"] == "cabin-1"

    # Public validate & join
    val = client.get(f"{ROOMS}/guest-invite/validate", params={"token": token})
    assert val.status_code == 200, val.text
    assert val.json()["room_name"] == "Cabin 1"

    joined = client.post(f"{ROOMS}/guest-invite/join", json={"token": token, "guest_name": "Client Priya"})
    assert joined.status_code == 200, joined.text
    guest_hdr = bearer(joined.json()["access_token"])

    # Guest starts restricted to cabin-1 only
    st = client.get(f"{ROOMS}/guest-access/status", headers=guest_hdr)
    assert st.status_code == 200, st.text
    assert st.json()["is_guest"] is True
    assert st.json()["access_mode"] == "specific_room"
    assert st.json()["allowed_rooms"] == ["cabin-1"]

    # Guest cannot create rooms or lock cabins
    assert client.post(f"{ROOMS}/", json={"name": "Nope", "type": "TEMPORARY", "capacity": 10}, headers=guest_hdr).status_code == 403
    assert client.post(f"{ROOMS}/locks/toggle", json={"room_name": "Cabin 1", "is_locked": True}, headers=guest_hdr).status_code == 403

    # Guest requests permission to enter Cabin 2 -> goes to Admin / Team Lead (NOT Employee)
    req = client.post(
        f"{ROOMS}/guest-access/request",
        json={"room_id": "cabin-2", "room_name": "Cabin 2"},
        headers=guest_hdr,
    )
    assert req.status_code == 200, req.text
    req_id = req.json()["id"]
    assert req.json()["status"] == "pending"

    assert client.get(f"{ROOMS}/guest-access/pending", headers=emp["headers"]).json() == []
    assert len(client.get(f"{ROOMS}/guest-access/pending", headers=tl["headers"]).json()) == 1
    assert len(client.get(f"{ROOMS}/guest-access/pending", headers=admin_hdr).json()) == 1

    # Employee is forbidden from approving
    assert client.post(
        f"{ROOMS}/guest-access/{req_id}/respond",
        json={"action": "approve_room"},
        headers=emp["headers"],
    ).status_code == 403

    # Team Lead approves Cabin 2 only
    res = client.post(
        f"{ROOMS}/guest-access/{req_id}/respond",
        json={"action": "approve_room"},
        headers=tl["headers"],
    )
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "approved_room"
    assert "cabin-2" in res.json()["allowed_rooms"]
    assert res.json()["access_mode"] == "specific_room"

    # Guest requests War Room -> Admin grants Approve All (Full Space)
    req2 = client.post(
        f"{ROOMS}/guest-access/request",
        json={"room_id": "war-room", "room_name": "War Room"},
        headers=guest_hdr,
    )
    res2 = client.post(
        f"{ROOMS}/guest-access/{req2.json()['id']}/respond",
        json={"action": "approve_all"},
        headers=admin_hdr,
    )
    assert res2.status_code == 200
    assert res2.json()["access_mode"] == "all_offices"


def test_guest_never_inherits_cabin_lock_ownership(client, org, db_session):
    admin_hdr = org_headers(org)
    guest = _make_user_with_role(db_session, org, UserRole.GUEST, f"g@{org['slug']}.example.com", "Visitor Raj")

    client.post(f"{PRESENCE}/update", json={"x": 235, "y": 428, "desk": "Cabin 1", "status": "ONLINE"}, headers=admin_hdr)
    client.post(f"{PRESENCE}/update", json={"x": 235, "y": 428, "desk": "Cabin 1", "status": "ONLINE"}, headers=guest["headers"])

    assert client.post(f"{ROOMS}/locks/toggle", json={"room_name": "Cabin 1", "is_locked": True}, headers=admin_hdr).status_code == 200

    # Admin leaves Cabin 1 while only Guest remains -> Cabin unlocks instead of transferring lock to Guest
    client.post(f"{PRESENCE}/update", json={"x": 235, "y": 704, "desk": "Reception Area", "status": "ONLINE"}, headers=admin_hdr)
    locks_snap = client.get(f"{ROOMS}/locks", headers=admin_hdr).json()
    assert locks_snap["locks"] == []


def test_guest_tenant_isolation(client, org, db_session):
    other_org = make_org(client, "other-guest-org")
    guest = _make_user_with_role(db_session, org, UserRole.GUEST, f"iso@{org['slug']}.example.com", "Guest Iso")
    client.post(f"{ROOMS}/guest-access/request", json={"room_id": "cabin-3", "room_name": "Cabin 3"}, headers=guest["headers"])
    assert client.get(f"{ROOMS}/guest-access/pending", headers=org_headers(other_org)).json() == []


def test_guest_appears_in_space_members_only_while_active_and_vanishes_on_leave_or_stale(client, org, db_session):
    admin_hdr = org_headers(org)
    inv = client.post(f"{ROOMS}/guest-invite", json={"room_id": "cabin-1"}, headers=admin_hdr)
    assert inv.status_code == 200
    token = inv.json()["token"]

    # Two guests join via invite
    g1 = client.post(f"{ROOMS}/guest-invite/join", json={"token": token, "guest_name": "Live Guest"}).json()
    g2 = client.post(f"{ROOMS}/guest-invite/join", json={"token": token, "guest_name": "TabClose Guest"}).json()

    # Both active guests appear in /chat/contacts (Space Members)
    contacts_before = client.get("/api/v1/chat/contacts", headers=admin_hdr).json()
    names_before = {c["name"] for c in contacts_before}
    assert "Live Guest" in names_before
    assert "TabClose Guest" in names_before

    # Guest 1 leaves / logs out -> deactivated and disappears immediately
    out = client.post("/api/v1/auth/logout", headers=bearer(g1["access_token"]))
    assert out.status_code == 200
    # Offline presence / logout removes Live Guest immediately
    contacts_after_leave = client.get("/api/v1/chat/contacts", headers=admin_hdr).json()
    names_after_leave = {c["name"] for c in contacts_after_leave}
    assert "Live Guest" not in names_after_leave
    assert "TabClose Guest" in names_after_leave

    # Guest 2 goes stale (> 90s without heartbeat/presence update, e.g. closed browser tab) -> disappears automatically
    g2_row = db_session.query(User).filter(User.full_name == "TabClose Guest").one()
    g2_pres = db_session.query(Presence).filter(Presence.user_id == g2_row.id).one()
    g2_pres.updated_at = datetime.now(timezone.utc) - timedelta(seconds=120)
    db_session.commit()

    contacts_after_stale = client.get("/api/v1/chat/contacts", headers=admin_hdr).json()
    names_after_stale = {c["name"] for c in contacts_after_stale}
    assert "TabClose Guest" not in names_after_stale
