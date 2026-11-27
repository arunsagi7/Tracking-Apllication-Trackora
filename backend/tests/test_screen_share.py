"""Consent-based live screen sharing: lifecycle, consent, RBAC, isolation, termination and audit.

LiveKit itself is not contacted: tokens are signed locally with a throwaway secret and room deletion is recorded.
"""

import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from pydantic import SecretStr, ValidationError

from app.core import clock
from app.core import monitoring_policy as policy
from app.core.config import Settings, get_settings
from app.integrations import livekit
from tests.conftest import STRONG_PASSWORD, bearer, make_org, make_staff, org_headers

SS = "/api/v1/screen-share"
ATT = "/api/v1/attendance"
POL = "/api/v1/monitoring/policy"
SECRET = "unit-test-livekit-secret-0123456789abcdef"
DAY = "2026-11-03"


def at(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=UTC)


@pytest.fixture
def set_now(monkeypatch):
    def _set(value: str) -> None:
        moment = at(value)
        monkeypatch.setattr(clock, "utcnow", lambda: moment)

    _set(f"{DAY}T09:00:00")
    return _set


@pytest.fixture
def lk(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "LIVEKIT_URL", "wss://example.livekit.cloud")
    monkeypatch.setattr(s, "LIVEKIT_API_KEY", "APItestkey")
    monkeypatch.setattr(s, "LIVEKIT_API_SECRET", SecretStr(SECRET))
    deleted: list[str] = []
    monkeypatch.setattr(livekit, "delete_room", lambda room: deleted.append(room) or True)
    return deleted


@pytest.fixture
def dept(client, org):
    r = client.post("/api/v1/departments/", json={"name": "Eng"}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()


@pytest.fixture
def worker(client, org, dept):
    return make_staff(client, org, "EMPLOYEE", code="W-1", department_id=dept["id"])


def ready(client, worker, set_now, when=f"{DAY}T09:00:00"):
    """Policy accepted, clocked in, desktop app online."""
    assert client.post(f"{POL}/accept", json={"version": policy.POLICY_VERSION}, headers=worker["headers"]).status_code == 200
    set_now(when)
    assert client.post(f"{ATT}/clock-in", headers=worker["headers"]).status_code == 200
    assert client.get(f"{SS}/my/pending", headers=worker["headers"]).status_code == 200


def ask(client, who, employee):
    return client.post(f"{SS}/requests", json={"employee_id": employee["id"]}, headers=who)


def row(client, who, employee):
    items = client.get(f"{SS}/employees", headers=who).json()["items"]
    return next(i for i in items if i["employee_id"] == employee["id"])


def events(client, admin, employee):
    items = client.get(f"{SS}/audit", headers=admin, params={"employee_id": employee["id"], "page_size": 100}).json()["items"]
    return [(e["event_type"], e["detail"]) for e in reversed(items)]


# ---- configuration -------------------------------------------------------------------------------------


def test_not_configured_is_reported_and_blocks_requests(client, org, worker, set_now, monkeypatch):
    # Pin the "LiveKit not configured" precondition regardless of the ambient .env: a developer
    # machine may have real LIVEKIT_* values set, which would otherwise make livekit_configured True.
    # This keeps the test hermetic so it exercises the not-configured code path everywhere (the
    # assertions below are unchanged).
    for _field in ("LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"):
        monkeypatch.setattr(get_settings(), _field, None)
    ready(client, worker, set_now)
    listing = client.get(f"{SS}/employees", headers=org_headers(org)).json()
    assert listing["configured"] is False
    assert row(client, org_headers(org), worker)["can_request"] is False
    r = ask(client, org_headers(org), worker)
    assert r.status_code == 503 and "not configured" in r.json()["error"]["message"].lower() if "error" in r.json() else r.status_code == 503


def _settings(**kw):
    base = dict(SECRET_KEY="x" * 40, JWT_SECRET_KEY="j" * 48, DATABASE_URL="postgresql+psycopg://u:p@localhost/db", ENVIRONMENT="production")
    return Settings(_env_file=None, **{**base, **kw})


def test_livekit_settings_validation():
    assert _settings().livekit_configured is False
    ok = _settings(LIVEKIT_URL="wss://p.livekit.cloud", LIVEKIT_API_KEY="k", LIVEKIT_API_SECRET="s" * 40)
    assert ok.livekit_configured is True
    with pytest.raises(ValidationError):  # partly configured
        _settings(LIVEKIT_URL="wss://p.livekit.cloud")
    with pytest.raises(ValidationError):  # plain ws:// in production
        _settings(LIVEKIT_URL="ws://p.livekit.cloud", LIVEKIT_API_KEY="k", LIVEKIT_API_SECRET="s" * 40)
    with pytest.raises(ValidationError):  # secret too short
        _settings(LIVEKIT_URL="wss://p.livekit.cloud", LIVEKIT_API_KEY="k", LIVEKIT_API_SECRET="short")
    assert "s" * 40 not in repr(ok)


def test_policy_is_new_version_and_discloses_screen_sharing(client, worker):
    assert policy.POLICY_VERSION != "2026-11-v1"
    body = client.get(POL, headers=worker["headers"]).json()
    assert body["version"] == policy.POLICY_VERSION and body["accepted"] is False  # everyone must re-accept
    assert body["screen_sharing"]
    assert not any("live screen views" in line.lower() and "not" not in line.lower() for line in body["not_collected"])
    assert any("never records" in line.lower() for line in body["not_collected"])


# ---- the consent flow ----------------------------------------------------------------------------------


def test_full_lifecycle_with_consent_tokens_and_audit(client, org, worker, set_now, lk):
    admin = org_headers(org)
    ready(client, worker, set_now)
    assert row(client, admin, worker)["state"] == "WORKING"
    req = ask(client, admin, worker)
    assert req.status_code == 201, req.text
    rid = req.json()["id"]
    assert req.json()["status"] == "PENDING"
    assert row(client, admin, worker)["state"] == "REQUEST_PENDING"

    # no viewer access and no way for the admin to publish before the employee approves
    assert client.post(f"{SS}/requests/{rid}/viewer-token", headers=admin).status_code == 422

    pending = client.get(f"{SS}/my/pending", headers=worker["headers"]).json()
    assert pending["request"]["id"] == rid and pending["request"]["requested_by_role"] == "ADMIN"

    ap = client.post(f"{SS}/my/{rid}/approve", headers=worker["headers"])
    assert ap.status_code == 200, ap.text
    pub = jwt.decode(ap.json()["token"], SECRET, algorithms=["HS256"], options={"verify_exp": False})
    assert pub["iss"] == "APItestkey" and pub["video"]["canPublish"] is True and pub["video"]["canSubscribe"] is False
    assert pub["video"]["canPublishSources"] == ["screen_share"] and pub["video"]["room"] == ap.json()["room"]
    assert pub["exp"] - pub["nbf"] <= get_settings().SCREEN_SHARE_TOKEN_TTL_SECONDS + 10
    assert SECRET not in ap.text

    vt = client.post(f"{SS}/requests/{rid}/viewer-token", headers=admin)
    assert vt.status_code == 200, vt.text
    view = jwt.decode(vt.json()["token"], SECRET, algorithms=["HS256"], options={"verify_exp": False})
    assert view["video"]["canPublish"] is False and view["video"]["canSubscribe"] is True and view["video"]["room"] == pub["video"]["room"]
    assert SECRET not in vt.text and vt.json()["url"] == "wss://example.livekit.cloud"

    assert client.post(f"{SS}/my/{rid}/started", headers=worker["headers"]).json()["status"] == "ACTIVE"
    assert row(client, admin, worker)["state"] == "SHARING"
    assert client.get(f"{SS}/employees", headers=admin).json()["sharing_count"] == 1
    set_now(f"{DAY}T09:00:20")
    hb = client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"]).json()
    assert hb["keep_sharing"] is True

    stop = client.post(f"{SS}/my/{rid}/stop", headers=worker["headers"]).json()
    assert stop["status"] == "ENDED" and stop["end_reason"] == "EMPLOYEE_STOPPED"
    assert lk == [ap.json()["room"]]  # kill switch used
    assert client.post(f"{SS}/requests/{rid}/viewer-token", headers=admin).status_code == 422
    assert client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"]).json()["keep_sharing"] is False
    kinds = [k for k, _ in events(client, admin, worker)]
    assert sorted(kinds) == sorted(["REQUESTED", "APPROVED", "VIEWER_JOINED", "STARTED", "ENDED"])


def test_rejection_is_shown_and_never_yields_tokens(client, org, worker, set_now, lk):
    admin = org_headers(org)
    ready(client, worker, set_now)
    rid = ask(client, admin, worker).json()["id"]
    rej = client.post(f"{SS}/my/{rid}/reject", headers=worker["headers"]).json()
    assert rej["status"] == "REJECTED" and rej["end_reason"] == "EMPLOYEE_REJECTED"
    assert row(client, admin, worker)["state"] == "REQUEST_REJECTED"
    assert client.post(f"{SS}/requests/{rid}/viewer-token", headers=admin).status_code == 422
    assert client.post(f"{SS}/my/{rid}/approve", headers=worker["headers"]).status_code == 409  # cannot approve afterwards
    assert ("REJECTED", "EMPLOYEE_REJECTED") in events(client, admin, worker)
    assert lk == []  # no room was ever opened


def test_unanswered_request_expires(client, org, worker, set_now, lk):
    admin = org_headers(org)
    ready(client, worker, set_now)
    rid = ask(client, admin, worker).json()["id"]
    set_now(f"{DAY}T09:03:00")  # past the 120 s answer window
    assert client.get(f"{SS}/requests/{rid}", headers=admin).json()["status"] == "EXPIRED"
    assert client.post(f"{SS}/my/{rid}/approve", headers=worker["headers"]).status_code == 409


def test_approved_but_never_started_expires(client, org, worker, set_now, lk):
    admin = org_headers(org)
    ready(client, worker, set_now)
    rid = ask(client, admin, worker).json()["id"]
    client.post(f"{SS}/my/{rid}/approve", headers=worker["headers"])
    set_now(f"{DAY}T09:05:00")
    st = client.get(f"{SS}/requests/{rid}", headers=admin).json()
    assert st["status"] == "EXPIRED" and st["end_reason"] == "NOT_STARTED"
    assert len(lk) == 1


# ---- preconditions -------------------------------------------------------------------------------------


def test_offline_employee_cannot_be_asked(client, org, worker, set_now, lk):
    admin = org_headers(org)
    ready(client, worker, set_now)
    set_now(f"{DAY}T09:02:00")  # the app last polled two minutes ago
    r = ask(client, admin, worker)
    assert r.status_code == 422 and "offline" in r.text.lower()
    assert row(client, admin, worker)["state"] == "OFFLINE"
    assert "offline" in row(client, admin, worker)["cannot_request_reason"].lower()


def test_not_clocked_in_on_break_and_policy_not_accepted(client, org, worker, set_now, lk):
    admin = org_headers(org)
    client.get(f"{SS}/my/pending", headers=worker["headers"])
    assert "policy" in ask(client, admin, worker).text.lower()  # not accepted yet
    client.post(f"{POL}/accept", json={"version": policy.POLICY_VERSION}, headers=worker["headers"])
    assert "not clocked in" in ask(client, admin, worker).text.lower()
    client.post(f"{ATT}/clock-in", headers=worker["headers"])
    client.post(f"{ATT}/break-start", headers=worker["headers"])
    client.get(f"{SS}/my/pending", headers=worker["headers"])
    assert "break" in ask(client, admin, worker).text.lower()


def test_only_one_open_request_per_employee(client, org, worker, set_now, lk):
    admin = org_headers(org)
    ready(client, worker, set_now)
    assert ask(client, admin, worker).status_code == 201
    assert ask(client, admin, worker).status_code == 409


# ---- who may ask ---------------------------------------------------------------------------------------


def test_employee_cannot_use_admin_endpoints(client, org, worker, set_now, lk):
    ready(client, worker, set_now)
    other = make_staff(client, org, "EMPLOYEE", code="W-2")
    assert client.get(f"{SS}/employees", headers=worker["headers"]).status_code == 403
    assert ask(client, worker["headers"], other).status_code == 403
    assert client.get(f"{SS}/audit", headers=worker["headers"]).status_code == 403
    assert client.get(f"{SS}/employees").status_code == 401


def test_manager_only_own_department_and_audit_is_admin_only(client, org, dept, worker, set_now, lk):
    ready(client, worker, set_now)
    d2 = client.post("/api/v1/departments/", json={"name": "Ops"}, headers=org_headers(org)).json()
    mgr = make_staff(client, org, "MANAGER", code="M-1", department_id=dept["id"])
    outsider = make_staff(client, org, "EMPLOYEE", code="O-1", department_id=d2["id"])
    ids = [i["employee_id"] for i in client.get(f"{SS}/employees", headers=mgr["headers"]).json()["items"]]
    assert worker["id"] in ids and outsider["id"] not in ids and mgr["id"] not in ids
    assert ask(client, mgr["headers"], outsider).status_code == 403
    assert ask(client, mgr["headers"], worker).status_code == 201
    assert client.get(f"{SS}/audit", headers=mgr["headers"]).status_code == 403


def test_admin_cannot_request_own_screen(client, org, set_now, lk):
    me = client.get("/api/v1/auth/me", headers=org_headers(org)).json()
    assert me  # the admin has no employee profile, so there is nothing to request
    assert client.post(f"{SS}/requests", json={"employee_id": str(uuid.uuid4())}, headers=org_headers(org)).status_code == 404


def test_other_organization_is_isolated(client, org, worker, set_now, lk):
    ready(client, worker, set_now)
    rid = ask(client, org_headers(org), worker).json()["id"]
    other_org = make_org(client, "rival")
    rival = org_headers(other_org)
    assert ask(client, rival, worker).status_code == 404
    assert client.get(f"{SS}/requests/{rid}", headers=rival).status_code == 404
    assert client.post(f"{SS}/requests/{rid}/stop", headers=rival).status_code == 404
    assert client.post(f"{SS}/requests/{rid}/viewer-token", headers=rival).status_code == 404
    assert client.get(f"{SS}/audit", headers=rival).json()["total"] == 0
    stranger = make_staff(client, other_org, "EMPLOYEE", code="S-1")
    assert client.post(f"{SS}/my/{rid}/approve", headers=stranger["headers"]).status_code == 404
    assert client.post(f"{SS}/my/{rid}/stop", headers=stranger["headers"]).status_code == 404


def test_another_employee_cannot_answer_my_request(client, org, dept, worker, set_now, lk):
    ready(client, worker, set_now)
    rid = ask(client, org_headers(org), worker).json()["id"]
    mate = make_staff(client, org, "EMPLOYEE", code="W-3", department_id=dept["id"])
    assert client.post(f"{SS}/my/{rid}/approve", headers=mate["headers"]).status_code == 404
    assert client.post(f"{SS}/my/{rid}/reject", headers=mate["headers"]).status_code == 404


def test_only_the_requester_gets_a_viewer_token(client, org, dept, worker, set_now, lk):
    admin = org_headers(org)
    ready(client, worker, set_now)
    mgr = make_staff(client, org, "MANAGER", code="M-2", department_id=dept["id"])
    rid = ask(client, mgr["headers"], worker).json()["id"]
    client.post(f"{SS}/my/{rid}/approve", headers=worker["headers"])
    assert client.post(f"{SS}/requests/{rid}/viewer-token", headers=admin).status_code == 404  # not the requester
    assert client.post(f"{SS}/requests/{rid}/viewer-token", headers=mgr["headers"]).status_code == 200


# ---- termination ---------------------------------------------------------------------------------------


def start_share(client, admin, worker, set_now):
    ready(client, worker, set_now)
    rid = ask(client, admin, worker).json()["id"]
    client.post(f"{SS}/my/{rid}/approve", headers=worker["headers"])
    client.post(f"{SS}/my/{rid}/started", headers=worker["headers"])
    return rid


def status(client, admin, rid):
    return client.get(f"{SS}/requests/{rid}", headers=admin).json()


def test_clock_out_ends_sharing(client, org, worker, set_now, lk):
    admin = org_headers(org)
    rid = start_share(client, admin, worker, set_now)
    set_now(f"{DAY}T10:00:00")
    assert client.post(f"{ATT}/clock-out", headers=worker["headers"]).status_code == 200
    s = status(client, admin, rid)
    assert s["status"] == "ENDED" and s["end_reason"] == "CLOCK_OUT" and len(lk) == 1


def test_break_ends_sharing(client, org, worker, set_now, lk):
    admin = org_headers(org)
    rid = start_share(client, admin, worker, set_now)
    client.post(f"{ATT}/break-start", headers=worker["headers"])
    assert status(client, admin, rid)["end_reason"] == "BREAK_STARTED" and len(lk) == 1


def test_logout_ends_sharing(client, org, worker, set_now, lk):
    admin = org_headers(org)
    rid = start_share(client, admin, worker, set_now)
    assert client.post("/api/v1/auth/logout", headers=worker["headers"]).status_code == 200
    s = status(client, admin, rid)
    assert s["status"] == "ENDED" and s["end_reason"] == "LOGOUT" and len(lk) == 1


def test_deactivation_ends_sharing_and_blocks_the_employee(client, org, worker, set_now, lk):
    """Authorization expiry: an employee made INACTIVE loses the share at once (room deleted)."""
    admin = org_headers(org)
    rid = start_share(client, admin, worker, set_now)
    r = client.put(f"/api/v1/employees/{worker['id']}", json={"employment_status": "INACTIVE"}, headers=admin)
    assert r.status_code == 200, r.text
    s = status(client, admin, rid)
    assert s["status"] == "ENDED" and s["end_reason"] == "ACCOUNT_DISABLED" and len(lk) == 1
    hb = client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"])
    assert hb.status_code != 200 or hb.json()["keep_sharing"] is False


def test_admin_stop_ends_sharing_and_cancel_pending(client, org, dept, worker, set_now, lk):
    admin = org_headers(org)
    rid = start_share(client, admin, worker, set_now)
    s = client.post(f"{SS}/requests/{rid}/stop", headers=admin).json()
    assert s["status"] == "ENDED" and s["end_reason"] == "ADMIN_STOPPED" and len(lk) == 1
    assert client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"]).json()["keep_sharing"] is False
    rid2 = ask(client, admin, worker).json()["id"]
    c = client.post(f"{SS}/requests/{rid2}/stop", headers=admin).json()
    assert c["status"] == "CANCELLED" and c["end_reason"] == "ADMIN_CANCELLED"


def test_lost_heartbeat_ends_sharing(client, org, worker, set_now, lk):
    admin = org_headers(org)
    rid = start_share(client, admin, worker, set_now)  # started 09:00:00
    set_now(f"{DAY}T09:01:30")  # 90 s of silence (e.g. the access token expired or the app died)
    s = status(client, admin, rid)
    assert s["status"] == "ENDED" and s["end_reason"] == "HEARTBEAT_LOST" and len(lk) == 1


def test_maximum_duration_ends_sharing(client, org, worker, set_now, lk, monkeypatch):
    monkeypatch.setattr(get_settings(), "SCREEN_SHARE_MAX_MINUTES", 1)
    admin = org_headers(org)
    rid = start_share(client, admin, worker, set_now)
    for sec in (20, 40, 59):
        set_now(f"{DAY}T09:00:{sec:02d}")
        client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"])
    set_now(f"{DAY}T09:01:10")
    client.post(f"{SS}/my/{rid}/heartbeat", headers=worker["headers"])
    assert status(client, admin, rid)["end_reason"] == "MAX_DURATION"


def test_midnight_rollover_ends_sharing(client, org, worker, set_now, lk):
    admin = org_headers(org)
    rid = start_share(client, admin, worker, set_now)
    set_now("2026-11-04T00:30:00")
    s = status(client, admin, rid)
    assert s["status"] == "ENDED" and s["end_reason"] in ("CLOCK_OUT", "HEARTBEAT_LOST")


def test_policy_version_change_requires_reacceptance(client, org, worker, set_now, lk, monkeypatch):
    admin = org_headers(org)
    ready(client, worker, set_now)
    monkeypatch.setattr(policy, "POLICY_VERSION", "2026-12-v3")  # the text changed: everyone must accept again
    r = ask(client, admin, worker)
    assert r.status_code == 422 and "policy" in r.text.lower()


def test_no_video_data_is_stored(client, org, worker, set_now, lk):
    """The requests table holds metadata only."""
    from app.models.screen_share import ScreenShareRequest
    cols = {c.name for c in ScreenShareRequest.__table__.columns}
    assert not {c for c in cols if any(w in c for w in ("frame", "video", "image", "recording", "screenshot", "blob"))}
