"""Admin-direct live monitoring: admins and department managers view their own organization's employees directly,
with a mandatory reason, without an organization authorization, notice period or policy acceptance (product decision,
23 Nov 2026). RBAC, isolation, every termination path, audit and retention. The optional authorization records
(policy v4) still work and can still end the views started under them.

LiveKit itself is not contacted: tokens are signed locally and room deletion is recorded (fixtures shared with
test_screen_share.py).
"""

import uuid
from datetime import datetime, timedelta

import jwt
import pytest
from pydantic import ValidationError

from app.core import monitoring_policy as policy
from app.core.config import get_settings
from app.core.security import hash_password
from app.models import User
from app.models.enums import UserRole
from tests.conftest import STRONG_PASSWORD, bearer, login, make_org, make_staff, org_headers
from tests.test_screen_share import ATT, POL, SECRET, SS, _settings, at, dept, lk, set_now, worker  # noqa: F401

DAY = "2026-11-03"          # the notice is published on this day (09:00 UTC)
LATER = "2026-11-11"        # 8 days later: the 7-day notice period is over
V3, V4 = policy.POLICY_VERSION, policy.DIRECT_POLICY_VERSION
REASON = "Support ticket 4711: reproduce the export error together"


@pytest.fixture
def switch(monkeypatch):
    """This server allows direct monitoring (development / testing only)."""
    monkeypatch.setattr(get_settings(), "LIVE_MONITORING_DIRECT_ALLOWED", True)


@pytest.fixture
def root(client, db_session):
    """The platform SUPER_ADMIN (cannot be self-registered; inserted directly, as in test_organizations)."""
    platform = make_org(client, "platform")
    email = f"root@{platform['slug']}.example.com"
    db_session.add(User(organization_id=uuid.UUID(platform["id"]), email=email,
                        password_hash=hash_password(STRONG_PASSWORD), role=UserRole.SUPER_ADMIN))
    db_session.flush()
    return bearer(login(client, email, platform["slug"]))


def auth_url(org) -> str:
    return f"{SS}/organizations/{org['id']}/authorization"


def authorize(client, root, org, **extra):
    body = {"authorization_reference": "HR-2026-118", "legal_review_reference": "Legal opinion LO-77, Adv. R. Mehta",
            "legal_review_approved_on": "2026-11-01", **extra}
    return client.post(auth_url(org), json=body, headers=root)


def accept(client, who, version=V4):
    return client.post(f"{POL}/accept", json={"version": version}, headers=who["headers"])


def at_work(client, who, set_now, when=f"{LATER}T09:00:00"):
    """Clocked in and the desktop app online."""
    set_now(when)
    assert client.post(f"{ATT}/clock-in", headers=who["headers"]).status_code == 200
    assert client.get(f"{SS}/my/pending", headers=who["headers"]).status_code == 200


def direct_ready(client, root, org, worker, set_now):
    """Nothing to authorize or accept: the worker is simply at work."""
    at_work(client, worker, set_now)


def authorized_ready(client, root, org, worker, set_now):
    """Optional authorization published on DAY, in force on LATER; the worker accepted v4 and is at work."""
    set_now(f"{DAY}T09:00:00")
    r = authorize(client, root, org)
    assert r.status_code == 201, r.text
    set_now(f"{LATER}T08:59:00")
    assert accept(client, worker).status_code == 200
    at_work(client, worker, set_now)


def start(client, who, employee, reason=REASON):
    return client.post(f"{SS}/direct", json={"employee_id": employee["id"], "reason": reason}, headers=who)


def go_live(client, admin, worker):
    """Admin starts; the employee's app picks it up, gets its token and reports started."""
    r = start(client, admin, worker)
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    assert client.post(f"{SS}/my/{rid}/direct-token", headers=worker["headers"]).status_code == 200
    assert client.post(f"{SS}/my/{rid}/started", headers=worker["headers"]).status_code == 200
    return rid


def status(client, admin, rid):
    return client.get(f"{SS}/requests/{rid}", headers=admin).json()


# ---- off by default, and who may switch it on -------------------------------------------------------------


def test_direct_viewing_needs_no_authorization_notice_or_policy_acceptance(client, org, worker, set_now, lk, switch):
    admin = org_headers(org)
    assert get_settings().direct_monitoring_allowed is True  # enabled for this test via the switch fixture (non-production)
    at_work(client, worker, set_now)  # the worker never accepted any policy
    lst = client.get(f"{SS}/employees", headers=admin).json()
    row = next(i for i in lst["items"] if i["employee_id"] == worker["id"])
    assert lst["direct_state"] == "DIRECT_ACTIVE" and row["direct_can_start"] is True, row
    assert row["can_request"] is False  # a consent REQUEST still needs the policy; a direct view does not
    r = start(client, admin, worker)
    assert r.status_code == 201, r.text
    assert r.json()["mode"] == "DIRECT" and r.json()["reason"] == REASON
    assert client.get(f"{SS}/my/pending", headers=worker["headers"]).json()["direct"]["reason"] == REASON


def test_the_policy_tells_employees_the_truth_about_live_viewing(client, org, worker):
    body = client.get(POL, headers=worker["headers"]).json()
    assert body["version"] == V3 and body["direct_monitoring"] is True
    text = " ".join(body["screen_sharing"])
    assert "without asking you first" in text and "Stop Sharing" in text and "reason" in text
    assert "must approve each request" not in text


def test_the_server_switch_turns_direct_viewing_off(client, org, worker, set_now, lk, monkeypatch):
    admin = org_headers(org)
    at_work(client, worker, set_now)
    monkeypatch.setattr(get_settings(), "LIVE_MONITORING_DIRECT_ALLOWED", False)
    lst = client.get(f"{SS}/employees", headers=admin).json()
    assert lst["direct_state"] == "DISABLED_ON_SERVER"
    assert all(i["direct_can_start"] is False for i in lst["items"])
    assert start(client, admin, worker).status_code == 403


def test_only_the_platform_super_admin_can_authorize(client, org, dept, worker, root, set_now, lk, switch):
    mgr = make_staff(client, org, "MANAGER", code="M-1", department_id=dept["id"])
    assert authorize(client, org_headers(org), org).status_code == 403          # the organization's ADMIN
    assert authorize(client, mgr["headers"], org).status_code == 403
    assert authorize(client, worker["headers"], org).status_code == 403
    assert client.post(f"{SS}/organizations/{uuid.uuid4()}/authorization", headers=root,
                       json={"authorization_reference": "x" * 5, "legal_review_reference": "y" * 5,
                             "legal_review_approved_on": "2026-11-01"}).status_code == 404
    r = authorize(client, root, org)
    assert r.status_code == 201, r.text
    a = r.json()["authorization"]
    assert a["authorization_reference"] == "HR-2026-118" and a["legal_review_reference"].startswith("Legal opinion")
    assert a["policy_version"] == V4 and a["approved_by_name"].startswith("root@")
    assert authorize(client, root, org).status_code == 409  # one open authorization per organization


def test_authorization_needs_the_server_switch_and_complete_legal_fields(client, org, root, set_now, lk, monkeypatch):
    monkeypatch.setattr(get_settings(), "LIVE_MONITORING_DIRECT_ALLOWED", False)
    assert authorize(client, root, org).status_code == 403  # switch off
    monkeypatch.setattr(get_settings(), "LIVE_MONITORING_DIRECT_ALLOWED", True)
    assert authorize(client, root, org, legal_review_reference="").status_code == 422
    assert authorize(client, root, org, legal_review_approved_on="2099-01-01").status_code == 422  # not reviewed yet


def test_direct_monitoring_is_off_by_default_and_fails_closed_in_production():
    # OFF by default in every environment, including production (_settings() uses ENVIRONMENT=production).
    assert _settings().LIVE_MONITORING_DIRECT_ALLOWED is False
    assert _settings().direct_monitoring_allowed is False
    # Non-production may enable it for authorized testing.
    assert _settings(ENVIRONMENT="development", LIVE_MONITORING_DIRECT_ALLOWED=True).direct_monitoring_allowed is True
    # Production with the switch on but MFA not enforced refuses to start (fail closed).
    with pytest.raises(ValidationError):
        _settings(LIVE_MONITORING_DIRECT_ALLOWED=True)
    # Production is allowed only once administrator MFA is actually enforced.
    assert _settings(LIVE_MONITORING_DIRECT_ALLOWED=True, ADMIN_MFA_ENFORCED=True).direct_monitoring_allowed is True


# ---- notice period and policy v4 ------------------------------------------------------------------------


def test_optional_authorization_keeps_its_notice_period_rules(client, org, worker, root, set_now, lk, switch):
    admin = org_headers(org)
    set_now(f"{DAY}T09:00:00")
    too_soon = (at(f"{DAY}T09:00:00") + timedelta(days=6)).isoformat()
    r = authorize(client, root, org, effective_at=too_soon)
    assert r.status_code == 422 and "7 days" in r.text
    st = authorize(client, root, org).json()
    assert st["state"] == "DIRECT_ACTIVE"  # direct viewing is not gated by the authorization
    assert datetime.fromisoformat(st["authorization"]["effective_at"]) == at(f"{DAY}T09:00:00") + timedelta(days=7)

    # The notice is out: employees see v4 at once and must accept it.
    body = client.get(POL, headers=worker["headers"]).json()
    assert body["version"] == V4 and body["accepted"] is False and body["direct_monitoring"] is True
    for section in ("screen_sharing", "audit_and_retention", "employee_rights", "sensitive_information"):
        assert body[section], section
    assert any("365 days" in line for line in body["audit_and_retention"])
    assert any("Stop Sharing" in line for line in body["screen_sharing"])
    assert accept(client, worker, V3).status_code == 422  # the old version can no longer be accepted
    assert accept(client, worker).status_code == 200

    # The optional authorization no longer gates direct viewing: it works inside the notice period too.
    at_work(client, worker, set_now, f"{DAY}T10:00:00")
    assert start(client, admin, worker).status_code == 201


def test_publishing_the_notice_requires_everyone_to_accept_v4(client, org, worker, root, set_now, lk, switch):
    set_now(f"{DAY}T08:00:00")
    assert accept(client, worker, V3).status_code == 200
    assert client.get(f"/api/v1/activity/tracking-status", headers=worker["headers"]).json()["policy_accepted"] is True
    set_now(f"{DAY}T09:00:00")
    authorize(client, root, org)
    ts = client.get("/api/v1/activity/tracking-status", headers=worker["headers"]).json()
    assert ts["policy_accepted"] is False and ts["policy_version"] == V4


# ---- the direct flow -----------------------------------------------------------------------------------


def test_direct_view_flow_reason_tokens_and_audit(client, org, dept, worker, root, set_now, lk, switch):
    admin = org_headers(org)
    direct_ready(client, root, org, worker, set_now)
    assert start(client, admin, worker, reason="").status_code == 422          # reason is mandatory
    assert start(client, admin, worker, reason="   look   ").status_code == 422  # ... and must say something
    r = start(client, admin, worker)
    assert r.status_code == 201, r.text
    req = r.json()
    rid = req["id"]
    assert req["mode"] == "DIRECT" and req["status"] == "APPROVED" and req["reason"] == REASON

    # The employee's app learns who is viewing and why (it shows this on the red indicator); nothing to answer.
    pending = client.get(f"{SS}/my/pending", headers=worker["headers"]).json()
    assert pending["request"] is None
    assert pending["direct"]["id"] == rid and pending["direct"]["reason"] == REASON
    assert pending["direct"]["requested_by_name"] == org["admin_email"]
    assert client.post(f"{SS}/my/{rid}/approve", headers=worker["headers"]).status_code == 409  # no consent step

    pub = client.post(f"{SS}/my/{rid}/direct-token", headers=worker["headers"])
    assert pub.status_code == 200, pub.text
    claims = jwt.decode(pub.json()["token"], SECRET, algorithms=["HS256"], options={"verify_exp": False})
    assert claims["video"]["canPublishSources"] == ["screen_share"] and claims["video"]["canSubscribe"] is False
    assert claims["exp"] - claims["nbf"] <= get_settings().SCREEN_SHARE_TOKEN_TTL_SECONDS + 5
    assert client.post(f"{SS}/my/{rid}/started", headers=worker["headers"]).json()["status"] == "ACTIVE"

    view = client.post(f"{SS}/requests/{rid}/viewer-token", headers=admin)
    assert view.status_code == 200
    vclaims = jwt.decode(view.json()["token"], SECRET, algorithms=["HS256"], options={"verify_exp": False})
    assert vclaims["video"]["canPublish"] is False and vclaims["video"]["canSubscribe"] is True

    log = client.get(f"{SS}/sessions", headers=admin, params={"mode": "DIRECT"}).json()
    s = log["items"][0]
    assert log["total"] == 1 and s["id"] == rid
    assert s["requested_by_name"] == org["admin_email"] and s["requested_by_role"] == "ADMIN"
    assert s["employee_id"] == worker["id"] and s["department"] == "Eng" and s["organization_id"] == org["id"]
    assert s["reason"] == REASON and s["authorization_reference"] is None and s["policy_version"] == V3
    assert s["started_at"] and s["ended_at"] is None and [v["name"] for v in s["viewers"]] == [org["admin_email"]]

    client.post(f"{SS}/requests/{rid}/stop", headers=admin)
    s = client.get(f"{SS}/sessions", headers=admin).json()["items"][0]
    assert s["ended_at"] and s["end_reason"] == "ADMIN_STOPPED" and len(lk) == 1
    events = [e["event_type"] for e in client.get(f"{SS}/audit", headers=admin).json()["items"]]
    assert {"DIRECT_REQUESTED", "DESKTOP_STARTING", "STARTED", "VIEWER_JOINED", "ENDED"} <= set(events)


def test_direct_preconditions_session_break_online(client, org, worker, root, set_now, lk, switch):
    admin = org_headers(org)
    set_now(f"{LATER}T09:00:00")
    r = start(client, admin, worker)
    assert r.status_code == 422 and "not clocked in" in r.text
    at_work(client, worker, set_now)
    client.post(f"{ATT}/break-start", headers=worker["headers"])
    r = start(client, admin, worker)
    assert r.status_code == 422 and "break" in r.text
    client.post(f"{ATT}/break-end", headers=worker["headers"])
    set_now(f"{LATER}T09:10:00")  # the desktop app has not polled for 10 minutes
    r = start(client, admin, worker)
    assert r.status_code == 422 and "offline" in r.text


def test_roles_departments_and_organizations(client, org, dept, worker, root, set_now, lk, switch):
    direct_ready(client, root, org, worker, set_now)
    d2 = client.post("/api/v1/departments/", json={"name": "Ops"}, headers=org_headers(org)).json()
    own_mgr = make_staff(client, org, "MANAGER", code="M-1", department_id=dept["id"])
    other_mgr = make_staff(client, org, "MANAGER", code="M-2", department_id=d2["id"])
    mate = make_staff(client, org, "EMPLOYEE", code="W-9", department_id=dept["id"])
    rival = make_org(client, "rival")
    assert start(client, mate["headers"], worker).status_code == 403
    assert start(client, other_mgr["headers"], worker).status_code == 403
    assert start(client, org_headers(rival), worker).status_code == 404
    assert client.get(f"{SS}/sessions", headers=own_mgr["headers"]).status_code == 403  # the log is admin-only
    assert client.get(auth_url(org), headers=org_headers(rival)).status_code == 404
    assert client.get(f"{SS}/sessions", headers=org_headers(rival)).json()["total"] == 0  # no cross-organization log
    assert client.post(f"{auth_url(org)}/revoke", json={"reason": "not mine"}, headers=org_headers(rival)).status_code == 404
    r = start(client, own_mgr["headers"], worker)
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    assert client.post(f"{SS}/requests/{rid}/viewer-token", headers=org_headers(org)).status_code == 404  # not the requester
    assert client.post(f"{SS}/my/{rid}/direct-token", headers=mate["headers"]).status_code == 404


def test_rate_limit_per_viewer(client, org, worker, root, set_now, lk, switch, monkeypatch):
    monkeypatch.setattr(get_settings(), "LIVE_MONITORING_MAX_DIRECT_PER_HOUR", 2)
    admin = org_headers(org)
    direct_ready(client, root, org, worker, set_now)
    for _ in range(2):
        rid = start(client, admin, worker).json()["id"]
        client.post(f"{SS}/requests/{rid}/stop", headers=admin)
    r = start(client, admin, worker)
    assert r.status_code == 429 and int(r.headers["Retry-After"]) > 0


def test_start_window_and_direct_token_rules(client, org, worker, root, set_now, lk, switch):
    admin = org_headers(org)
    direct_ready(client, root, org, worker, set_now)
    rid = start(client, admin, worker).json()["id"]
    set_now(f"{LATER}T09:03:00")  # the app never started within 120 s
    assert client.post(f"{SS}/my/{rid}/direct-token", headers=worker["headers"]).status_code == 409
    assert client.post(f"{SS}/my/{rid}/started", headers=worker["headers"]).status_code == 409
    s = status(client, admin, rid)
    assert s["status"] == "EXPIRED" and s["end_reason"] == "NOT_STARTED"


# ---- termination ------------------------------------------------------------------------------------------


@pytest.mark.parametrize("how, reason", [
    ("employee", "EMPLOYEE_STOPPED"), ("admin", "ADMIN_STOPPED"), ("break", "BREAK_STARTED"),
    ("clock_out", "CLOCK_OUT"), ("logout", "LOGOUT"), ("deactivate", "ACCOUNT_DISABLED"),
    ("silence", "HEARTBEAT_LOST"), ("revoke", "AUTHORIZATION_REVOKED"), ("root_revoke", "AUTHORIZATION_REVOKED"),
    ("switch_off", "AUTHORIZATION_REVOKED"), ("midnight", "CLOCK_OUT"),
])
def test_every_termination_path(client, org, worker, root, set_now, lk, switch, monkeypatch, how, reason):
    admin = org_headers(org)
    (authorized_ready if how in ("revoke", "root_revoke") else direct_ready)(client, root, org, worker, set_now)
    rid = go_live(client, admin, worker)
    actions = {
        "employee": lambda: client.post(f"{SS}/my/{rid}/stop", headers=worker["headers"]),
        "admin": lambda: client.post(f"{SS}/requests/{rid}/stop", headers=admin),
        "break": lambda: client.post(f"{ATT}/break-start", headers=worker["headers"]),
        "clock_out": lambda: client.post(f"{ATT}/clock-out", headers=worker["headers"]),
        "logout": lambda: client.post("/api/v1/auth/logout", headers=worker["headers"]),
        "deactivate": lambda: client.put(f"/api/v1/employees/{worker['id']}", json={"employment_status": "INACTIVE"}, headers=admin),
        "silence": lambda: set_now(f"{LATER}T09:01:30"),  # no heartbeat: token expired, network gone or app closed
        "revoke": lambda: client.post(f"{SS}/authorization/revoke", json={"reason": "Works council objection"}, headers=admin),
        "root_revoke": lambda: client.post(f"{auth_url(org)}/revoke", json={"reason": "Contract ended"}, headers=root),
        "switch_off": lambda: monkeypatch.setattr(get_settings(), "LIVE_MONITORING_DIRECT_ALLOWED", False),
        "midnight": lambda: set_now(f"{LATER[:-2]}12T00:00:30"),
    }
    actions[how]()
    s = status(client, admin, rid)
    assert s["status"] == "ENDED" and s["end_reason"] == reason, s
    assert len(lk) == 1  # the LiveKit room was deleted (kill switch)


def test_heartbeat_tells_the_app_to_stop_after_revocation(client, org, worker, root, set_now, lk, switch):
    admin = org_headers(org)
    authorized_ready(client, root, org, worker, set_now)
    rid = go_live(client, admin, worker)
    assert client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"]).json()["keep_sharing"] is True
    client.post(f"{SS}/authorization/revoke", json={"reason": "Policy withdrawn"}, headers=admin)
    hb = client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"]).json()
    assert hb["keep_sharing"] is False and hb["end_reason"] == "AUTHORIZATION_REVOKED"


def test_viewer_losing_access_ends_the_view(client, org, dept, worker, root, set_now, lk, switch):
    direct_ready(client, root, org, worker, set_now)
    d2 = client.post("/api/v1/departments/", json={"name": "Ops"}, headers=org_headers(org)).json()
    mgr = make_staff(client, org, "MANAGER", code="M-1", department_id=dept["id"])
    rid = go_live(client, mgr["headers"], worker)
    r = client.put(f"/api/v1/employees/{mgr['id']}", json={"department_id": d2["id"]}, headers=org_headers(org))
    assert r.status_code == 200, r.text
    s = status(client, org_headers(org), rid)
    assert s["status"] == "ENDED" and s["end_reason"] == "VIEWER_ACCESS_REVOKED"


def test_maximum_duration(client, org, worker, root, set_now, lk, switch, monkeypatch):
    monkeypatch.setattr(get_settings(), "SCREEN_SHARE_MAX_MINUTES", 1)
    admin = org_headers(org)
    direct_ready(client, root, org, worker, set_now)
    rid = go_live(client, admin, worker)
    for sec in (20, 40, 59):
        set_now(f"{LATER}T09:00:{sec:02d}")
        client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"])
    set_now(f"{LATER}T09:01:10")
    client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"])
    assert status(client, admin, rid)["end_reason"] == "MAX_DURATION"


# ---- revocation of the optional authorization ------------------------------------------------------------


def test_revoking_the_optional_authorization_ends_its_views_but_direct_viewing_stays_available(
        client, org, worker, root, set_now, lk, switch):
    admin = org_headers(org)
    authorized_ready(client, root, org, worker, set_now)
    rid = go_live(client, admin, worker)
    st = client.post(f"{SS}/authorization/revoke", json={"reason": "Pilot finished"}, headers=admin).json()
    assert st["current_policy_version"] == V3
    assert st["history"][0]["revoked_by_name"] == org["admin_email"] and st["history"][0]["revocation_reason"] == "Pilot finished"
    assert status(client, admin, rid)["end_reason"] == "AUTHORIZATION_REVOKED"
    r = start(client, admin, worker)  # direct viewing itself needs no authorization
    assert r.status_code == 201, r.text


# ---- audit findings fixed in this phase ---------------------------------------------------------------


def test_consent_share_can_not_start_after_its_start_window(client, org, worker, set_now, lk):
    from tests.test_screen_share import DAY as D, ask, ready
    admin = org_headers(org)
    ready(client, worker, set_now)
    rid = ask(client, admin, worker).json()["id"]
    assert client.post(f"{SS}/my/{rid}/approve", headers=worker["headers"]).status_code == 200
    set_now(f"{D}T09:05:00")  # nobody read the request in between
    assert client.post(f"{SS}/my/{rid}/started", headers=worker["headers"]).status_code == 409
    assert status(client, admin, rid)["end_reason"] == "NOT_STARTED"


def test_policy_change_ends_a_running_share(client, org, worker, set_now, lk, monkeypatch):
    from tests.test_screen_share import start_share
    admin = org_headers(org)
    rid = start_share(client, admin, worker, set_now)
    monkeypatch.setattr(policy, "POLICY_VERSION", "2026-12-v3b")
    hb = client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"]).json()
    assert hb["keep_sharing"] is False and hb["end_reason"] == "POLICY_NOT_ACCEPTED"


# ---- retention -------------------------------------------------------------------------------------------


def test_logs_are_deleted_after_the_retention_period(client, org, worker, root, set_now, lk, switch):
    admin = org_headers(org)
    direct_ready(client, root, org, worker, set_now)
    rid = go_live(client, admin, worker)
    client.post(f"{SS}/my/{rid}/stop", headers=worker["headers"])
    assert client.get(f"{SS}/sessions", headers=admin).json()["total"] == 1
    set_now((at(f"{LATER}T09:00:00") + timedelta(days=366)).isoformat())
    assert client.get(f"{SS}/sessions", headers=admin).json()["total"] == 0
    assert client.get(f"{SS}/audit", headers=admin).json()["total"] == 0
    assert client.get(f"{SS}/authorization", headers=admin).json()["history"] == []


def test_no_screen_content_is_stored():
    from app.models.screen_share import LiveMonitoringAuthorization, ScreenShareRequest
    for table in (ScreenShareRequest.__table__, LiveMonitoringAuthorization.__table__):
        cols = {c.name for c in table.columns}
        assert not {c for c in cols if any(w in c for w in ("frame", "video", "image", "recording", "screenshot", "blob"))}
