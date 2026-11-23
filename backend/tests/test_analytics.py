"""Productivity analytics (Step 13): calculations, filters, authorization, isolation, CSV.

Fixture data (organization time zone UTC; 2026-11-03 is a Tuesday):

  Dev  worker  Ann   11-03 clock in 09:00, break 12:00-12:30, clock out 17:00  -> attendance 27000 s, break 1800 s
                     apps   chrome 09:00-10:00 (3600) + 11:20-11:50 (1800), code 10:00-11:00 (3600)
                     states ACTIVE 09:00-11:00 (7200) + 11:20-11:50 (1800), IDLE 11:00-11:20 (1200)
                     11-04 clock in 09:00, out 10:00 -> attendance 3600 s; code 09:00-09:40 (2400);
                     ACTIVE 09:00-09:40 (2400), IDLE 09:40-09:50 (600)
  Ops  worker  Bob   11-03 clock in 09:00, out 13:00 -> 14400 s; chrome 09:00-10:00 (3600); ACTIVE 09:00-10:00 (3600), IDLE 10:00-10:10 (600)
"""

import uuid
from datetime import UTC, datetime

import pytest

from app.core import clock
from app.core import monitoring_policy as policy
from tests.conftest import make_org, make_staff, org_headers

AN = "/api/v1/analytics"
ATT = "/api/v1/attendance"
ACT = "/api/v1/activity"
D1, D2 = "2026-11-03", "2026-11-04"


def at(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=UTC)


@pytest.fixture
def set_now(monkeypatch):
    def _set(value: str) -> None:
        moment = at(value)
        monkeypatch.setattr(clock, "utcnow", lambda: moment)

    return _set


def app_ev(day, start, end, name):
    return {"client_event_id": str(uuid.uuid4()), "app_name": name, "process_id": 1,
            "started_at": f"{day}T{start}:00Z", "ended_at": f"{day}T{end}:00Z"}


def st_ev(day, state, start, end):
    return {"client_event_id": str(uuid.uuid4()), "state": state,
            "started_at": f"{day}T{start}:00Z", "ended_at": f"{day}T{end}:00Z"}


def work_day(client, who, set_now, day, start, end, apps=(), states=(), brk=None):
    """Accept the policy (once), work from ``start`` to ``end`` with an optional break, upload the events."""
    client.post("/api/v1/monitoring/policy/accept", json={"version": policy.POLICY_VERSION}, headers=who["headers"])
    set_now(f"{day}T{start}:00")
    r = client.post(f"{ATT}/clock-in", headers=who["headers"])
    assert r.status_code == 200, r.text
    session = r.json()["active_session"]["id"]
    if brk:
        set_now(f"{day}T{brk[0]}:00")
        assert client.post(f"{ATT}/break-start", headers=who["headers"]).status_code == 200
        set_now(f"{day}T{brk[1]}:00")
        assert client.post(f"{ATT}/break-end", headers=who["headers"]).status_code == 200
    set_now(f"{day}T{end}:00")
    assert client.post(f"{ATT}/clock-out", headers=who["headers"]).status_code == 200
    r = client.post(f"{ACT}/events", headers=who["headers"], json={
        "work_session_id": session, "app_events": list(apps), "state_events": list(states)})
    assert r.status_code == 200 and r.json()["rejected"] == 0, r.text


@pytest.fixture
def world(client, org, set_now):
    admin = org_headers(org)
    dev = client.post("/api/v1/departments/", json={"name": "Dev"}, headers=admin).json()["id"]
    ops = client.post("/api/v1/departments/", json={"name": "Ops"}, headers=admin).json()["id"]
    ann = make_staff(client, org, "EMPLOYEE", code="ANN-1", department_id=dev)
    bob = make_staff(client, org, "EMPLOYEE", code="BOB-1", department_id=ops)
    work_day(client, ann, set_now, D1, "09:00", "17:00", brk=("12:00", "12:30"),
             apps=[app_ev(D1, "09:00", "10:00", "chrome"), app_ev(D1, "10:00", "11:00", "code"),
                   app_ev(D1, "11:20", "11:50", "chrome")],
             states=[st_ev(D1, "ACTIVE", "09:00", "11:00"), st_ev(D1, "IDLE", "11:00", "11:20"),
                     st_ev(D1, "ACTIVE", "11:20", "11:50")])
    work_day(client, ann, set_now, D2, "09:00", "10:00", apps=[app_ev(D2, "09:00", "09:40", "code")],
             states=[st_ev(D2, "ACTIVE", "09:00", "09:40"), st_ev(D2, "IDLE", "09:40", "09:50")])
    work_day(client, bob, set_now, D1, "09:00", "13:00", apps=[app_ev(D1, "09:00", "10:00", "chrome")],
             states=[st_ev(D1, "ACTIVE", "09:00", "10:00"), st_ev(D1, "IDLE", "10:00", "10:10")])
    set_now(f"{D2}T18:00:00")
    return dict(org=org, admin=admin, dev=dev, ops=ops, ann=ann, bob=bob)


def q(frm=D1, to=D2, **extra):
    parts = [f"date_from={frm}", f"date_to={to}"] + [f"{k}={v}" for k, v in extra.items()]
    return "?" + "&".join(parts)


def get(client, path, headers, **kw):
    return client.get(f"{AN}{path}{q(**kw)}", headers=headers)


# ---- overview calculations ------------------------------------------------------------------------------


def test_overview_numbers_are_exact_and_separate(client, world):
    body = get(client, "/overview", world["admin"]).json()
    assert body["total_employees"] == 2
    assert body["attendance_seconds"] == 27000 + 3600 + 14400
    assert body["break_seconds"] == 1800
    assert body["active_seconds"] == 7200 + 1800 + 2400 + 3600
    assert body["idle_seconds"] == 1200 + 600 + 600
    assert body["recorded_app_seconds"] == 3600 + 3600 + 1800 + 2400 + 3600
    assert body["employees_with_activity"] == 2
    assert body["avg_active_seconds"] == body["active_seconds"] // 2
    assert body["avg_idle_seconds"] == body["idle_seconds"] // 2
    # attendance is not the sum of active + idle; the response explains each measurement
    assert body["attendance_seconds"] != body["active_seconds"] + body["idle_seconds"]
    assert {"attendance", "active", "idle", "break", "app_usage", "gap"} <= set(body["definitions"])


def test_date_filter_limits_every_total(client, world):
    one = get(client, "/overview", world["admin"], frm=D1, to=D1).json()
    assert one["attendance_seconds"] == 27000 + 14400
    assert one["idle_seconds"] == 1200 + 600
    two = get(client, "/overview", world["admin"], frm=D2, to=D2).json()
    assert two["attendance_seconds"] == 3600 and two["active_seconds"] == 2400
    assert two["employees_with_activity"] == 1 and two["avg_active_seconds"] == 2400


def test_department_and_employee_filters(client, world):
    dev = get(client, "/overview", world["admin"], department_id=world["dev"]).json()
    assert dev["total_employees"] == 1 and dev["active_seconds"] == 7200 + 1800 + 2400
    ops = get(client, "/overview", world["admin"], department_id=world["ops"]).json()
    assert ops["attendance_seconds"] == 14400 and ops["idle_seconds"] == 600
    bob = get(client, "/overview", world["admin"], employee_id=world["bob"]["id"]).json()
    assert bob["total_employees"] == 1 and bob["active_seconds"] == 3600


def test_working_now_counts_open_sessions_and_live_time(client, world, set_now):
    carl = make_staff(client, world["org"], "EMPLOYEE", code="CAR-1", department_id=world["dev"])
    set_now("2026-11-05T09:00:00")
    assert client.post(f"{ATT}/clock-in", headers=carl["headers"]).status_code == 200
    set_now("2026-11-05T10:30:00")
    body = get(client, "/overview", world["admin"], frm="2026-11-05", to="2026-11-05").json()
    assert body["working_now"] == 1 and body["on_break_now"] == 0
    assert body["attendance_seconds"] == 5400          # 1 h 30 min so far, from the server clock
    assert body["active_seconds"] == 0                 # no activity data: not invented from attendance
    client.post(f"{ATT}/break-start", headers=carl["headers"])
    set_now("2026-11-05T10:40:00")
    body = get(client, "/overview", world["admin"], frm="2026-11-05", to="2026-11-05").json()
    assert body["on_break_now"] == 1 and body["working_now"] == 0 and body["break_seconds"] == 600


# ---- employee table ---------------------------------------------------------------------------------------


def test_employee_table_columns_search_sort_and_pagination(client, world):
    body = get(client, "/employees", world["admin"], sort_by="idle", sort_dir="desc").json()
    assert body["total"] == 2
    ann, bob = body["items"]
    assert (ann["employee_code"], bob["employee_code"]) == ("ANN-1", "BOB-1")
    assert ann["department_name"] == "Dev" and ann["attendance_seconds"] == 30600
    assert (ann["active_seconds"], ann["idle_seconds"], ann["break_seconds"]) == (11400, 1800, 1800)
    assert ann["top_app"] == "code" and ann["top_app_seconds"] == 6000     # code 3600+2400 beats chrome 5400
    assert ann["last_activity_at"].startswith("2026-11-04T09:50")
    assert bob["top_app"] == "chrome"
    asc = get(client, "/employees", world["admin"], sort_by="attendance", sort_dir="asc").json()["items"]
    assert [r["employee_code"] for r in asc] == ["BOB-1", "ANN-1"]
    page2 = get(client, "/employees", world["admin"], sort_by="code", page=2, page_size=1).json()
    assert page2["total"] == 2 and [r["employee_code"] for r in page2["items"]] == ["BOB-1"]
    found = get(client, "/employees", world["admin"], search="bob").json()
    assert [r["employee_code"] for r in found["items"]] == ["BOB-1"]
    assert get(client, "/employees", world["admin"], search="nobody").json()["items"] == []


def test_employee_without_data_has_zeros_not_fake_numbers(client, world):
    make_staff(client, world["org"], "EMPLOYEE", code="NEW-1")
    rows = {r["employee_code"]: r for r in get(client, "/employees", world["admin"]).json()["items"]}
    new = rows["NEW-1"]
    assert new["has_activity"] is False and new["top_app"] is None and new["last_activity_at"] is None
    assert (new["attendance_seconds"], new["active_seconds"], new["idle_seconds"]) == (0, 0, 0)


def test_employee_detail_daily_rows_and_apps(client, world):
    body = client.get(f"{AN}/employees/{world['ann']['id']}{q()}", headers=world["admin"]).json()
    assert [d["date"] for d in body["days"]] == [D1, D2]
    assert body["days"][0]["attendance_seconds"] == 27000 and body["days"][0]["idle_seconds"] == 1200
    assert [a["app_name"] for a in body["apps"]] == ["code", "chrome"]
    assert client.get(f"{AN}/employees/{uuid.uuid4()}{q()}", headers=world["admin"]).status_code == 404


# ---- applications -------------------------------------------------------------------------------------------


def test_app_usage_percent_sessions_and_employees(client, world):
    body = get(client, "/apps", world["admin"]).json()
    total = body["total_seconds"]
    assert total == 15000
    rows = {a["app_name"]: a for a in body["apps"]}
    assert rows["chrome"]["total_seconds"] == 9000 and rows["chrome"]["sessions"] == 3 and rows["chrome"]["employees"] == 2
    assert rows["code"]["total_seconds"] == 6000 and rows["code"]["employees"] == 1
    assert rows["chrome"]["percent"] == 60.0 and rows["code"]["percent"] == 40.0
    assert all(a["category"] is None for a in body["apps"])             # nothing is classified automatically
    only = get(client, "/apps", world["admin"], employee_id=world["bob"]["id"]).json()
    assert [(a["app_name"], a["employees"]) for a in only["apps"]] == [("chrome", 1)]


def test_categories_are_admin_configured_only(client, world):
    cfg = client.get(f"{AN}/app-categories", headers=world["admin"]).json()
    assert cfg["categories"] == [] and cfg["classification_policy"] == "" and "does not" in cfg["note"]
    r = client.put(f"{AN}/app-categories", json={"app_name": "Chrome", "category": "Browsing"}, headers=world["admin"])
    assert r.status_code == 200 and r.json()["categories"] == [{"app_name": "Chrome", "category": "Browsing"}]
    apps = get(client, "/apps", world["admin"]).json()
    assert {a["app_name"]: a["category"] for a in apps["apps"]} == {"chrome": "Browsing", "code": None}
    assert {c["category"]: c["percent"] for c in apps["categories"]} == {"Browsing": 60.0, None: 40.0}
    client.put(f"{AN}/classification-policy", json={"classification_policy": "Categories describe tools, not people."},
               headers=world["admin"])
    assert "not people" in client.get(f"{AN}/app-categories", headers=world["admin"]).json()["classification_policy"]
    gone = client.put(f"{AN}/app-categories", json={"app_name": "CHROME", "category": None}, headers=world["admin"])
    assert gone.json()["categories"] == []
    manager = make_staff(client, world["org"], "MANAGER", code="MGR-X", department_id=world["dev"])
    assert client.put(f"{AN}/app-categories", json={"app_name": "x", "category": "y"}, headers=manager["headers"]).status_code == 403
    assert client.put(f"{AN}/classification-policy", json={"classification_policy": "x"}, headers=manager["headers"]).status_code == 403
    assert client.get(f"{AN}/app-categories", headers=manager["headers"]).status_code == 200


# ---- idle ---------------------------------------------------------------------------------------------------


def test_idle_report(client, world):
    body = get(client, "/idle", world["admin"]).json()
    assert body["total_idle_seconds"] == 2400 and body["periods"] == 3
    assert body["avg_period_seconds"] == 800 and body["longest_period_seconds"] == 1200
    assert [(d["date"], d["idle_seconds"], d["periods"], d["longest_seconds"]) for d in body["daily"]] == [
        (D1, 1800, 2, 1200), (D2, 600, 1, 600)]
    assert body["employees"][0]["employee_code"] == "ANN-1" and body["employees"][0]["longest_seconds"] == 1200


# ---- trends / departments -------------------------------------------------------------------------------------


def test_trends_day_week_month(client, world):
    day = get(client, "/trends", world["admin"]).json()
    assert [p["bucket"] for p in day["points"]] == [D1, D2]
    assert day["points"][0]["active_seconds"] == 7200 + 1800 + 3600 and day["points"][1]["attendance_seconds"] == 3600
    assert day["top_apps"][0] == "chrome"
    week = get(client, "/trends", world["admin"], granularity="week").json()
    assert [p["bucket"] for p in week["points"]] == ["2026-11-02"]                    # Monday of that week
    assert week["points"][0]["idle_seconds"] == 2400
    month = get(client, "/trends", world["admin"], granularity="month").json()
    assert [p["bucket"] for p in month["points"]] == ["2026-11-01"]
    assert month["points"][0]["attendance_seconds"] == 45000
    assert sum(p["other_seconds"] + sum(p["apps"].values()) for p in day["app_points"]) == 15000
    assert client.get(f"{AN}/trends{q(granularity='year')}", headers=world["admin"]).status_code == 422


def test_department_analytics(client, world):
    items = {d["department_name"]: d for d in get(client, "/departments", world["admin"]).json()["items"]}
    assert items["Dev"]["employee_count"] == 1 and items["Dev"]["attendance_seconds"] == 30600
    assert items["Dev"]["avg_active_seconds"] == 11400 and items["Dev"]["avg_idle_seconds"] == 1800
    assert items["Dev"]["top_apps"][0] == {"app_name": "code", "seconds": 6000}
    assert items["Ops"]["attendance_seconds"] == 14400 and items["Ops"]["top_apps"] == [{"app_name": "chrome", "seconds": 3600}]


# ---- authorization & isolation ----------------------------------------------------------------------------------


ENDPOINTS = ["/overview", "/employees", "/apps", "/idle", "/trends", "/departments", "/app-categories",
             "/export/employees"]


def test_employees_and_anonymous_users_are_refused(client, world):
    for path in ENDPOINTS:
        assert client.get(f"{AN}{path}{q()}", headers=world["ann"]["headers"]).status_code == 403, path
        assert client.get(f"{AN}{path}{q()}").status_code == 401, path


def test_manager_sees_only_their_department(client, world):
    mgr = make_staff(client, world["org"], "MANAGER", code="MGR-1", department_id=world["dev"])
    h = mgr["headers"]
    ov = get(client, "/overview", h).json()
    assert ov["total_employees"] == 2 or ov["total_employees"] == 1          # manager + Ann are both in Dev
    assert ov["attendance_seconds"] == 30600 and ov["idle_seconds"] == 1800
    rows = get(client, "/employees", h).json()["items"]
    assert {r["employee_code"] for r in rows} <= {"ANN-1", "MGR-1"} and "BOB-1" not in {r["employee_code"] for r in rows}
    assert [a["app_name"] for a in get(client, "/apps", h).json()["apps"]] == ["code", "chrome"]
    assert {d["department_name"] for d in get(client, "/departments", h).json()["items"]} == {"Dev"}
    assert get(client, "/overview", h, department_id=world["ops"]).status_code == 403
    assert get(client, "/overview", h, employee_id=world["bob"]["id"]).status_code == 404
    assert client.get(f"{AN}/employees/{world['bob']['id']}{q()}", headers=h).status_code == 404
    assert get(client, "/export/employees", h, department_id=world["ops"]).status_code == 403
    csv = get(client, "/export/employees", h).text
    assert "BOB-1" not in csv and "ANN-1" in csv


def test_manager_without_department_sees_nothing(client, world):
    lone = make_staff(client, world["org"], "MANAGER", code="MGR-0")
    assert get(client, "/overview", lone["headers"]).json()["attendance_seconds"] == 0
    assert get(client, "/employees", lone["headers"]).json()["items"] == []
    assert get(client, "/apps", lone["headers"]).json()["apps"] == []


def test_other_organizations_data_is_invisible(client, world):
    other = make_org(client, "other")
    h = org_headers(other)
    assert get(client, "/overview", h).json()["attendance_seconds"] == 0
    assert get(client, "/overview", h).json()["total_employees"] <= 1
    assert get(client, "/employees", h).json()["items"] == []
    assert get(client, "/apps", h).json()["apps"] == []
    assert get(client, "/overview", h, employee_id=world["ann"]["id"]).status_code == 404
    assert get(client, "/overview", h, department_id=world["dev"]).status_code == 404
    assert client.get(f"{AN}/employees/{world['ann']['id']}{q()}", headers=h).status_code == 404
    assert "ANN-1" not in get(client, "/export/employees", h).text
    client.put(f"{AN}/app-categories", json={"app_name": "chrome", "category": "Theirs"}, headers=h)
    assert all(a["category"] is None for a in get(client, "/apps", world["admin"]).json()["apps"])


def test_bad_parameters_are_rejected(client, world):
    h = world["admin"]
    assert get(client, "/overview", h, frm=D2, to=D1).status_code == 422
    assert get(client, "/overview", h, frm="2024-01-01", to="2026-01-01").status_code == 422
    assert get(client, "/employees", h, sort_by="salary").status_code == 422
    assert get(client, "/employees", h, page_size=1000).status_code == 422
    assert get(client, "/overview", h, frm="not-a-date").status_code == 422


# ---- empty results & CSV ------------------------------------------------------------------------------------------


def test_empty_range_returns_empty_not_errors(client, world):
    h = world["admin"]
    empty = dict(frm="2025-01-01", to="2025-01-07")
    assert get(client, "/overview", h, **empty).json()["active_seconds"] == 0
    assert get(client, "/apps", h, **empty).json() ["apps"] == []
    idle = get(client, "/idle", h, **empty).json()
    assert idle["periods"] == 0 and idle["avg_period_seconds"] == 0 and idle["daily"] == []
    assert get(client, "/trends", h, **empty).json()["points"] == []
    assert all(d["attendance_seconds"] == 0 for d in get(client, "/departments", h, **empty).json()["items"])
    csv = get(client, "/export/apps", h, **empty)
    assert csv.status_code == 200 and "# No data for the selected filters" in csv.text


def test_csv_export(client, world):
    r = get(client, "/export/employees", world["admin"], department_id=world["dev"])
    assert r.headers["content-type"].startswith("text/csv") and "attachment" in r.headers["content-disposition"]
    text = r.text
    assert "Generated at (UTC)" in text and "2026-11-04T18:00:00" in text
    assert f"{D1} to {D2}" in text and "department=Dev" in text
    assert "Employee name,Employee ID,Department,Attendance (hh:mm:ss),Attendance (seconds)" in text
    assert "ANN-1" in text and "BOB-1" not in text and "08:30:00,30600" in text
    apps = get(client, "/export/apps", world["admin"]).text
    assert "Application,Category,Usage (hh:mm:ss)" in apps and "chrome" in apps
    for kind in ("departments", "idle", "trends"):
        assert get(client, f"/export/{kind}", world["admin"]).status_code == 200
    assert client.get(f"{AN}/export/secrets{q()}", headers=world["admin"]).status_code == 422


def test_csv_blocks_formula_injection(client, world, set_now):
    evil = make_staff(client, world["org"], "EMPLOYEE", code="EVIL-1", department_id=world["dev"])
    work_day(client, evil, set_now, "2026-11-05", "09:00", "10:00", apps=[app_ev("2026-11-05", "09:00", "09:30", "=HYPERLINK(1)")],
             states=[st_ev("2026-11-05", "ACTIVE", "09:00", "09:30")])
    text = get(client, "/export/apps", world["admin"], frm="2026-11-05", to="2026-11-05").text
    assert "'=HYPERLINK(1)" in text and "\r\n=HYPERLINK" not in text
    client.post("/api/v1/departments/", json={"name": "=SUM(1)"}, headers=world["admin"])
    depts = get(client, "/export/departments", world["admin"], frm="2026-11-05", to="2026-11-05").text
    assert "'=SUM(1)" in depts and "\r\n=SUM" not in depts


def test_analytics_do_not_count_a_session_forgotten_open_for_days(client, db_session, monkeypatch):
    """A session left open past midnight is closed at that midnight, never counted up to 'now'."""
    from datetime import UTC, datetime

    from app.core import clock
    from tests.conftest import make_org, make_staff, org_headers

    org = make_org(client)
    worker = make_staff(client, org, "EMPLOYEE", code="W-9")
    monkeypatch.setattr(clock, "utcnow", lambda: datetime(2026, 11, 3, 10, 0, tzinfo=UTC))
    assert client.post("/api/v1/attendance/clock-in", headers=worker["headers"]).status_code == 200
    monkeypatch.setattr(clock, "utcnow", lambda: datetime(2026, 11, 12, 10, 0, tzinfo=UTC))
    r = client.get("/api/v1/analytics/overview", params={"date_from": "2026-11-03", "date_to": "2026-11-12"},
                   headers=org_headers(org))
    assert r.status_code == 200, r.text
    totals = r.json()
    assert totals["attendance_seconds"] == 14 * 3600     # 10:00 -> midnight on the first day, nothing more
