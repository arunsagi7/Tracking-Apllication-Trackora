"""Activity monitoring (Step 12): policy, upload rules, isolation and reports.

Time is the server clock ``app.core.clock.utcnow`` (replaced per test). 2026-11-03 is a Tuesday.
"""

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.core import clock
from app.core import monitoring_policy as policy
from app.database.session import engine
from tests.conftest import make_org, make_staff, org_headers

ATT = "/api/v1/attendance"
ACT = "/api/v1/activity"
POL = "/api/v1/monitoring/policy"
DAY = "2026-11-03"


def at(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=UTC)


@pytest.fixture
def set_now(monkeypatch):
    def _set(value: str) -> None:
        moment = at(value)
        monkeypatch.setattr(clock, "utcnow", lambda: moment)

    return _set


@pytest.fixture
def worker(client, org):
    return make_staff(client, org, "EMPLOYEE", code="W-1")


def accept(client, who):
    return client.post(f"{POL}/accept", json={"version": policy.POLICY_VERSION}, headers=who["headers"])


def clock_in(client, who, set_now, when=f"{DAY}T09:00:00"):
    set_now(when)
    r = client.post(f"{ATT}/clock-in", headers=who["headers"])
    assert r.status_code == 200, r.text
    return r.json()["active_session"]["id"]


def app_event(start, end, name="chrome", pid=100, eid=None):
    return {"client_event_id": eid or str(uuid.uuid4()), "app_name": name, "process_id": pid,
            "started_at": f"{DAY}T{start}:00Z", "ended_at": f"{DAY}T{end}:00Z"}


def state_event(state, start, end, eid=None):
    return {"client_event_id": eid or str(uuid.uuid4()), "state": state,
            "started_at": f"{DAY}T{start}:00Z", "ended_at": f"{DAY}T{end}:00Z"}


def upload(client, who, session_id, apps=(), states=()):
    return client.post(f"{ACT}/events", headers=who["headers"], json={
        "work_session_id": session_id, "app_events": list(apps), "state_events": list(states)})


@pytest.fixture
def ready(client, worker, set_now):
    """An employee who accepted the policy and is clocked in at 09:00 (server time 09:30 afterwards)."""
    assert accept(client, worker).status_code == 200
    session_id = clock_in(client, worker, set_now)
    set_now(f"{DAY}T10:00:00")
    return worker, session_id


# ---- policy ---------------------------------------------------------------------------------------


def test_policy_lists_what_is_and_is_not_collected(client, worker):
    body = client.get(POL, headers=worker["headers"]).json()
    assert body["version"] == policy.POLICY_VERSION and body["accepted"] is False
    assert any("Keystrokes" in item for item in body["not_collected"])
    assert any("Window titles" in item for item in body["not_collected"])


def test_accept_policy_is_idempotent_and_records_time(client, worker, set_now):
    set_now(f"{DAY}T08:00:00")
    first = accept(client, worker).json()
    second = accept(client, worker).json()
    assert first["accepted"] and second["accepted"]
    assert first["accepted_at"] == second["accepted_at"]


def test_accepting_an_outdated_policy_version_is_refused(client, worker):
    r = client.post(f"{POL}/accept", json={"version": "1999-old"}, headers=worker["headers"])
    assert r.status_code == 422


def test_admin_without_employee_profile_cannot_use_policy_or_upload(client, org):
    assert client.get(POL, headers=org_headers(org)).status_code == 422
    r = client.post(f"{ACT}/events", headers=org_headers(org),
                    json={"work_session_id": str(uuid.uuid4()), "app_events": [], "state_events": []})
    assert r.status_code == 422


# ---- tracking status (what the desktop app asks the server) ------------------------------------------


def test_tracking_status_follows_policy_clock_and_break(client, worker, set_now):
    def reason():
        r = client.get(f"{ACT}/tracking-status", headers=worker["headers"]).json()
        return r["reason"], r["allowed"]

    set_now(f"{DAY}T09:00:00")
    assert reason() == ("POLICY_NOT_ACCEPTED", False)
    accept(client, worker)
    assert reason() == ("NOT_CLOCKED_IN", False)
    clock_in(client, worker, set_now)
    assert reason() == ("OK", True)
    set_now(f"{DAY}T10:00:00")
    client.post(f"{ATT}/break-start", headers=worker["headers"])
    assert reason() == ("ON_BREAK", False)
    set_now(f"{DAY}T10:15:00")
    client.post(f"{ATT}/break-end", headers=worker["headers"])
    assert reason() == ("OK", True)
    client.post(f"{ATT}/clock-out", headers=worker["headers"])
    assert reason() == ("NOT_CLOCKED_IN", False)


def test_tracking_status_for_account_without_profile(client, org):
    r = client.get(f"{ACT}/tracking-status", headers=org_headers(org)).json()
    assert r["allowed"] is False and r["reason"] == "NO_EMPLOYEE_PROFILE"


# ---- upload ---------------------------------------------------------------------------------------


def test_upload_requires_accepted_policy(client, worker, set_now):
    sid = clock_in(client, worker, set_now)
    set_now(f"{DAY}T10:00:00")
    r = upload(client, worker, sid, apps=[app_event("09:05", "09:10")])
    assert r.status_code == 403


def test_upload_stores_events_for_the_caller(client, ready):
    who, sid = ready
    r = upload(client, who, sid,
               apps=[app_event("09:05", "09:10"), app_event("09:10", "09:20", "excel", 200)],
               states=[state_event("ACTIVE", "09:05", "09:20")])
    assert r.status_code == 200, r.text
    assert r.json() == {"accepted": 3, "duplicates": 0, "rejected": 0, "rejected_events": []}
    items = client.get(f"{ACT}/timeline?day={DAY}", headers=who["headers"]).json()["items"]
    assert [(i["kind"], i["app_name"] or i["state"], i["duration_seconds"]) for i in items] == [
        ("APP", "chrome", 300), ("STATE", "ACTIVE", 900), ("APP", "excel", 600)]


def test_resending_a_batch_creates_no_duplicates(client, ready):
    who, sid = ready
    batch = [app_event("09:05", "09:10")]
    assert upload(client, who, sid, apps=batch).json()["accepted"] == 1
    again = upload(client, who, sid, apps=batch).json()
    assert (again["accepted"], again["duplicates"]) == (0, 1)
    assert len(client.get(f"{ACT}/timeline?day={DAY}", headers=who["headers"]).json()["items"]) == 1


def test_events_outside_the_work_session_are_rejected_individually(client, ready):
    who, sid = ready  # session started 09:00, server time is 10:00
    before = app_event("08:00", "08:30")            # before clock-in
    future = app_event("10:30", "10:45")            # after "now"
    reversed_ = app_event("09:30", "09:20")
    good = app_event("09:05", "09:10")
    r = upload(client, who, sid, apps=[before, future, reversed_, good]).json()
    assert r["accepted"] == 1 and r["rejected"] == 3
    reasons = {e["client_event_id"]: e["reason"] for e in r["rejected_events"]}
    assert reasons[before["client_event_id"]] == "outside_work_session"
    assert reasons[future["client_event_id"]] == "outside_work_session"
    assert reasons[reversed_["client_event_id"]] == "invalid_time_range"


def test_clock_skew_within_tolerance_is_accepted(client, ready):
    who, sid = ready
    slightly_early = {**app_event("09:00", "09:05"), "started_at": f"{DAY}T08:59:00Z"}
    assert upload(client, who, sid, apps=[slightly_early]).json()["accepted"] == 1


def test_queued_events_can_be_uploaded_after_clock_out(client, ready, set_now):
    who, sid = ready
    set_now(f"{DAY}T12:00:00")
    client.post(f"{ATT}/clock-out", headers=who["headers"])
    set_now(f"{DAY}T12:30:00")
    r = upload(client, who, sid, apps=[app_event("11:00", "11:30")])
    assert r.json()["accepted"] == 1
    # ...but nothing may be recorded for a time after the session ended
    late = upload(client, who, sid, apps=[app_event("12:10", "12:20")]).json()
    assert late["accepted"] == 0 and late["rejected_events"][0]["reason"] == "outside_work_session"


def test_session_too_old_is_refused(client, ready, set_now):
    who, sid = ready
    set_now(f"{DAY}T12:00:00")
    client.post(f"{ATT}/clock-out", headers=who["headers"])
    set_now("2026-11-20T12:00:00")
    assert upload(client, who, sid, apps=[app_event("11:00", "11:30")]).status_code == 422


def test_batch_limit(client, ready):
    who, sid = ready
    events = [app_event("09:05", "09:06") for _ in range(501)]
    assert upload(client, who, sid, apps=events).status_code == 422
    mixed = upload(client, who, sid, apps=events[:300], states=[state_event("ACTIVE", "09:05", "09:06") for _ in range(201)])
    assert mixed.status_code == 422


def test_client_cannot_send_employee_or_organization(client, ready):
    who, sid = ready
    body = {"work_session_id": sid, "employee_id": str(uuid.uuid4()), "organization_id": str(uuid.uuid4()),
            "app_events": [], "state_events": []}
    assert client.post(f"{ACT}/events", headers=who["headers"], json=body).status_code == 422
    event = {**app_event("09:05", "09:10"), "employee_id": str(uuid.uuid4())}
    assert upload(client, who, sid, apps=[event]).status_code == 422


def test_cannot_upload_into_someone_elses_session(client, org, ready, set_now):
    who, sid = ready
    other = make_staff(client, org, "EMPLOYEE", code="W-2")
    accept(client, other)
    assert upload(client, other, sid, apps=[app_event("09:05", "09:10")]).status_code == 404
    assert upload(client, other, str(uuid.uuid4()), apps=[app_event("09:05", "09:10")]).status_code == 404


def test_cannot_upload_into_another_organizations_session(client, ready, set_now):
    who, sid = ready
    org_b = make_org(client, "other")
    spy = make_staff(client, org_b, "EMPLOYEE", code="S-1")
    accept(client, spy)
    assert upload(client, spy, sid, apps=[app_event("09:05", "09:10")]).status_code == 404


def test_app_names_are_sanitized_and_empty_rejected(client, ready):
    who, sid = ready
    r = upload(client, who, sid, apps=[app_event("09:05", "09:10", "chr\x00ome\n"), app_event("09:11", "09:12", "\x01\x02")])
    body = r.json()
    assert body["accepted"] == 1 and body["rejected_events"][0]["reason"] == "empty_app_name"
    items = client.get(f"{ACT}/timeline?day={DAY}", headers=who["headers"]).json()["items"]
    assert items[0]["app_name"] == "chrome"


def test_inactive_employee_cannot_upload(client, org, ready):
    who, sid = ready
    r = client.put(f"/api/v1/employees/{who['id']}", json={"employment_status": "INACTIVE"}, headers=org_headers(org))
    assert r.status_code == 200, r.text
    assert upload(client, who, sid, apps=[app_event("09:05", "09:10")]).status_code == 403


# ---- reading: who may see what ----------------------------------------------------------------------


def seed(client, who, sid):
    r = upload(client, who, sid,
               apps=[app_event("09:05", "09:15", "chrome"), app_event("09:15", "09:20", "excel", 2),
                     app_event("09:30", "09:40", "chrome")],
               states=[state_event("ACTIVE", "09:05", "09:20"), state_event("IDLE", "09:20", "09:30"),
                       state_event("ACTIVE", "09:30", "09:40")])
    assert r.json()["accepted"] == 6


def test_employee_sees_own_but_not_others(client, org, ready):
    who, sid = ready
    seed(client, who, sid)
    other = make_staff(client, org, "EMPLOYEE", code="W-2")
    assert client.get(f"{ACT}/timeline?day={DAY}", headers=other["headers"]).json()["items"] == []
    r = client.get(f"{ACT}/timeline?day={DAY}&employee_id={who['id']}", headers=other["headers"])
    assert r.status_code == 403
    for path in ("apps", "idle", "report"):
        assert client.get(f"{ACT}/{path}?date_from={DAY}&date_to={DAY}", headers=who["headers"]).status_code == 403


def test_my_summary_returns_own_activity(client, ready):
    who, sid = ready
    seed(client, who, sid)
    r = client.get(f"{ACT}/my-summary?date_from={DAY}&date_to={DAY}", headers=who["headers"])
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["total_active_seconds"], body["total_idle_seconds"]) == (1500, 600)
    assert {a["app_name"]: a["total_seconds"] for a in body["apps"]} == {"chrome": 1200, "excel": 300}
    assert body["daily"] == [{"date": DAY, "active_seconds": 1500, "idle_seconds": 600}]


def test_my_summary_is_isolated_and_available_to_employees(client, org, ready):
    who, sid = ready
    seed(client, who, sid)
    other = make_staff(client, org, "EMPLOYEE", code="W-9")
    # An employee may read their OWN summary, even though apps/idle/report are manager-only (403) for them.
    assert client.get(f"{ACT}/my-summary?date_from={DAY}&date_to={DAY}", headers=who["headers"]).status_code == 200
    # A different employee sees only their own (empty) data, never W-1's.
    theirs = client.get(f"{ACT}/my-summary?date_from={DAY}&date_to={DAY}", headers=other["headers"]).json()
    assert theirs["total_active_seconds"] == 0 and theirs["apps"] == [] and theirs["daily"] == []


def test_employee_can_reclassify_own_idle_as_work(client, ready):
    who, sid = ready
    idle_id = str(uuid.uuid4())
    upload(client, who, sid, states=[
        state_event("ACTIVE", "09:05", "09:20"),
        state_event("IDLE", "09:20", "09:30", eid=idle_id),
    ])
    before = client.get(f"{ACT}/my-summary?date_from={DAY}&date_to={DAY}", headers=who["headers"]).json()
    assert (before["total_active_seconds"], before["total_idle_seconds"]) == (900, 600)
    r = client.post(f"{ACT}/idle/reclassify", json={"client_event_id": idle_id, "reason": "reviewing a document"}, headers=who["headers"])
    assert r.status_code == 200, r.text
    assert r.json()["reclassified"] is True and r.json()["state"] == "ACTIVE"
    after = client.get(f"{ACT}/my-summary?date_from={DAY}&date_to={DAY}", headers=who["headers"]).json()
    assert (after["total_active_seconds"], after["total_idle_seconds"]) == (1500, 0)


def test_reclassify_is_idempotent_and_isolated(client, org, ready):
    who, sid = ready
    idle_id = str(uuid.uuid4())
    upload(client, who, sid, states=[state_event("IDLE", "09:20", "09:30", eid=idle_id)])
    assert client.post(f"{ACT}/idle/reclassify", json={"client_event_id": idle_id}, headers=who["headers"]).status_code == 200
    assert client.post(f"{ACT}/idle/reclassify", json={"client_event_id": idle_id}, headers=who["headers"]).status_code == 200
    # still exactly one idle->active reclassification in effect: 600s now active, 0 idle
    after = client.get(f"{ACT}/my-summary?date_from={DAY}&date_to={DAY}", headers=who["headers"]).json()
    assert (after["total_active_seconds"], after["total_idle_seconds"]) == (600, 0)
    other = make_staff(client, org, "EMPLOYEE", code="W-8")
    assert client.post(f"{ACT}/idle/reclassify", json={"client_event_id": idle_id}, headers=other["headers"]).status_code == 404


def test_cannot_reclassify_active_time(client, ready):
    who, sid = ready
    active_id = str(uuid.uuid4())
    upload(client, who, sid, states=[state_event("ACTIVE", "09:05", "09:20", eid=active_id)])
    r = client.post(f"{ACT}/idle/reclassify", json={"client_event_id": active_id}, headers=who["headers"])
    assert r.status_code == 422


def test_admin_sees_employee_timeline_and_summaries(client, org, ready):
    who, sid = ready
    seed(client, who, sid)
    head = org_headers(org)
    t = client.get(f"{ACT}/timeline?day={DAY}&employee_id={who['id']}", headers=head)
    assert t.status_code == 200 and len(t.json()["items"]) == 6

    apps = client.get(f"{ACT}/apps?date_from={DAY}&date_to={DAY}", headers=head).json()
    by = {a["app_name"]: a["total_seconds"] for a in apps["apps"]}
    assert by == {"chrome": 1200, "excel": 300} and apps["apps"][0]["app_name"] == "chrome"
    assert apps["total_seconds"] == 1500

    idle = client.get(f"{ACT}/idle?date_from={DAY}&date_to={DAY}", headers=head).json()
    row = idle["employees"][0]
    assert (row["idle_seconds"], row["active_seconds"], row["idle_periods"]) == (600, 1500, 1)
    assert row["employee_code"] == "W-1"
    assert (idle["total_idle_seconds"], idle["total_active_seconds"]) == (600, 1500)

    report = client.get(f"{ACT}/report?date_from={DAY}&date_to={DAY}", headers=head).json()
    assert len(report["rows"]) == 1
    r = report["rows"][0]
    assert r["date"] == DAY and r["total_usage_seconds"] == 1500
    assert (r["idle_seconds"], r["active_seconds"]) == (600, 1500)
    assert r["apps"] == [{"app_name": "chrome", "seconds": 1200, "websites": []},
                         {"app_name": "excel", "seconds": 300, "websites": []}]


def test_reports_group_by_the_organization_time_zone(client, org, ready, set_now):
    who, sid = ready
    seed(client, who, sid)
    head = org_headers(org)
    assert client.put(f"{ATT}/settings", json={"timezone": "Asia/Kolkata"}, headers=head).status_code == 200
    # 09:05-09:40 UTC is 14:35-15:10 IST: still 2026-11-03 locally
    report = client.get(f"{ACT}/report?date_from={DAY}&date_to={DAY}", headers=head).json()
    assert report["timezone"] == "Asia/Kolkata" and report["rows"][0]["total_usage_seconds"] == 1500
    # a different organization time zone moves the day boundary: UTC-12 puts 09:05 UTC on the previous day
    assert client.put(f"{ATT}/settings", json={"timezone": "Etc/GMT+12"}, headers=head).status_code == 200
    prev = client.get(f"{ACT}/report?date_from=2026-11-02&date_to=2026-11-02", headers=head).json()
    assert prev["rows"][0]["date"] == "2026-11-02"


def test_manager_is_limited_to_their_department(client, org, ready):
    who, sid = ready
    seed(client, who, sid)
    dev = client.post("/api/v1/departments/", json={"name": "Dev"}, headers=org_headers(org)).json()["id"]
    ops = client.post("/api/v1/departments/", json={"name": "Ops"}, headers=org_headers(org)).json()["id"]
    client.put(f"/api/v1/employees/{who['id']}", json={"department_id": dev}, headers=org_headers(org))
    same = make_staff(client, org, "MANAGER", code="M-1", department_id=dev)
    elsewhere = make_staff(client, org, "MANAGER", code="M-2", department_id=ops)

    q = f"?date_from={DAY}&date_to={DAY}"
    assert len(client.get(f"{ACT}/report{q}", headers=same["headers"]).json()["rows"]) == 1
    assert client.get(f"{ACT}/report{q}", headers=elsewhere["headers"]).json()["rows"] == []
    assert client.get(f"{ACT}/timeline?day={DAY}&employee_id={who['id']}", headers=same["headers"]).status_code == 200
    assert client.get(f"{ACT}/timeline?day={DAY}&employee_id={who['id']}", headers=elsewhere["headers"]).status_code == 404
    assert client.get(f"{ACT}/apps{q}&department_id={dev}", headers=elsewhere["headers"]).status_code == 403


def test_other_organizations_see_nothing(client, ready):
    who, sid = ready
    seed(client, who, sid)
    org_b = make_org(client, "rival")
    head = org_headers(org_b)
    q = f"?date_from={DAY}&date_to={DAY}"
    assert client.get(f"{ACT}/report{q}", headers=head).json()["rows"] == []
    assert client.get(f"{ACT}/apps{q}", headers=head).json()["apps"] == []
    assert client.get(f"{ACT}/idle{q}", headers=head).json()["employees"] == []
    assert client.get(f"{ACT}/timeline?day={DAY}&employee_id={who['id']}", headers=head).status_code == 404


def test_date_range_is_limited_and_validated(client, org):
    head = org_headers(org)
    assert client.get(f"{ACT}/report?date_from=2026-01-01&date_to=2026-06-01", headers=head).status_code == 422
    assert client.get(f"{ACT}/report?date_from=2026-11-05&date_to=2026-11-01", headers=head).status_code == 422


def test_endpoints_require_authentication(client):
    for method, path in (("get", f"{ACT}/tracking-status"), ("post", f"{ACT}/events"), ("get", f"{ACT}/report"),
                         ("get", POL), ("post", f"{POL}/accept")):
        assert getattr(client, method)(path).status_code == 401


# ---- database integrity ----------------------------------------------------------------------------


def test_database_rejects_event_pointing_at_another_organizations_session(client, ready):
    who, sid = ready
    org_b = make_org(client, "intruder")
    victim = make_staff(client, org_b, "EMPLOYEE", code="V-1")
    with engine.begin() as conn:
        with pytest.raises(IntegrityError):
            conn.execute(text(
                "INSERT INTO application_usage_events (id, organization_id, employee_id, work_session_id, "
                "client_event_id, app_name, process_id, started_at, ended_at, duration_seconds) VALUES "
                "(gen_random_uuid(), :org, :emp, :sess, gen_random_uuid(), 'x', 1, now(), now() + interval '1 min', 60)"
            ), {"org": org_b["id"], "emp": victim["id"], "sess": sid})


def test_tracking_stops_when_the_session_is_left_open_past_midnight(client, worker, set_now):
    assert accept(client, worker).status_code == 200
    clock_in(client, worker, set_now, f"{DAY}T22:00:00")
    set_now("2026-11-04T03:00:00")                       # after local (UTC) midnight, never clocked out
    r = client.get(f"{ACT}/tracking-status", headers=worker["headers"]).json()
    assert r["allowed"] is False and r["reason"] == "NOT_CLOCKED_IN"
