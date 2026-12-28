"""HRMS recurring lifecycle (missed / expired / rejected days, one ID per series, history) and task KPI.

Time is ``app.core.clock.utcnow`` (moved per test). 2026-11-03 is a Tuesday; the organization's day is UTC's.
"""

from datetime import UTC, date, datetime, timedelta

import pytest

from app.core import clock
from tests.conftest import make_staff, org_headers
from tests.test_task_hrms_parity import _department, _person

pytestmark = pytest.mark.usefixtures("without_task_checkin")

TASKS = "/api/v1/tasks"
KPI = f"{TASKS}/kpi"
TUE = date(2026, 11, 3)


@pytest.fixture
def at(monkeypatch):
    def move(day: date, hour: int = 10) -> None:
        moment = datetime(day.year, day.month, day.day, hour, tzinfo=UTC)
        monkeypatch.setattr(clock, "utcnow", lambda: moment)

    move(TUE)
    return move


@pytest.fixture
def team(client, org, at):
    dept = _department(client, org, "Design")
    lead = _person(client, org, "RK-TL", "TEAM_LEAD", department_id=dept["id"], team_lead_order=1)
    a = _person(client, org, "RK-A", department_id=dept["id"], reports_to_user_id=lead["user_id"])
    b = _person(client, org, "RK-B", department_id=dept["id"], reports_to_user_id=lead["user_id"])
    return dept, lead, a, b


def _series(client, headers, employee, start=TUE, **extra):
    r = client.post(f"{TASKS}/recurring", json={
        "task_name": "Daily banner", "project_name": "Banners", "assigned_to_employee_id": employee["id"],
        "start_date": start.isoformat(), "weekdays": [0, 1, 2, 3, 4, 5, 6], "allotted_time": 2, **extra,
    }, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def _rows(client, person, bucket="all", **params):
    r = client.get(f"{TASKS}/workspace", params={"mode": "recurring", "scope": "mine", "bucket": bucket, **params},
                   headers=person["headers"])
    assert r.status_code == 200, r.text
    return {row["generated_for_date"]: row for row in r.json()}


def _do(client, person, task, action, **body):
    r = client.post(f"{TASKS}/{task['id']}/{action}", json=body, headers=person["headers"])
    assert r.status_code == 200, r.text
    return r.json()


# ---- lifecycle --------------------------------------------------------------------------------------
def test_past_days_are_missed_expired_or_kept(client, org, team, at):
    _, _, a, _ = team
    _series(client, org_headers(org), a)
    started = _rows(client, a)["2026-11-03"]
    _do(client, a, started, "start")

    at(TUE + timedelta(days=1))
    submitted = _rows(client, a)["2026-11-04"]
    _do(client, a, submitted, "submit", employee_remarks="done")

    at(TUE + timedelta(days=3))  # Thursday was never opened by anyone
    rows = _rows(client, a)
    assert {day: row["status"] for day, row in rows.items()} == {
        "2026-11-03": "EXPIRED", "2026-11-04": "SUBMITTED", "2026-11-05": "MISSED", "2026-11-06": "NOT_STARTED",
    }
    # The timer ran from 10:00 and stopped at midnight, not when somebody next looked.
    assert float(rows["2026-11-03"]["total_time_taken"]) == 14
    assert client.get(f"{TASKS}/active-session", headers=a["headers"]).json()["active"] is False

    assert set(_rows(client, a, "active")) == {"2026-11-06"}
    assert set(_rows(client, a, "submitted")) == {"2026-11-04"}
    assert set(_rows(client, a, "completed")) == {"2026-11-03", "2026-11-05"}


def test_an_overnight_page_cannot_work_on_yesterday(client, org, team, at):
    _, _, a, _ = team
    _series(client, org_headers(org), a)
    task = _rows(client, a)["2026-11-03"]
    at(TUE + timedelta(days=1), 1)
    r = client.post(f"{TASKS}/{task['id']}/start", headers=a["headers"])
    assert r.status_code == 422 and "missed" in r.json()["error"]["message"]
    assert client.get(f"{TASKS}/{task['id']}", headers=a["headers"]).json()["status"] == "MISSED"


def test_paused_work_expires_and_its_break_ends_at_midnight(client, org, team, at, db_session):
    from app.models.task_timer import TaskPauseLog

    _, _, a, _ = team
    _series(client, org_headers(org), a)
    task = _rows(client, a)["2026-11-03"]
    _do(client, a, task, "start")
    at(TUE, 12)
    _do(client, a, task, "pause", reason="Lunch")
    at(TUE + timedelta(days=2))
    row = _rows(client, a)["2026-11-03"]
    assert row["status"] == "EXPIRED" and float(row["total_time_taken"]) == 2
    pause = db_session.query(TaskPauseLog).filter_by(task_id=task["id"]).one()
    assert pause.end_time == datetime(2026, 11, 4, tzinfo=UTC)


def test_a_series_shares_one_id_and_other_codes_stay_unique(client, org, team, at):
    _, _, a, b = team
    first = _series(client, org_headers(org), a, start=TUE - timedelta(days=2))
    second = _series(client, org_headers(org), b)
    assert (first["task_code"], second["task_code"]) == ("RTASK-1", "RTASK-2")
    rows = _rows(client, a)
    assert {row["task_code"] for row in rows.values()} == {"RTASK-1"}
    assert [rows[d]["sub_task_code"] for d in sorted(rows)] == ["RD-1", "RD-2", "RD-3"]
    assert _rows(client, b)["2026-11-03"]["sub_task_code"] == "RD-4"


def test_editing_a_schedule_never_adds_past_days(client, org, team, at):
    _, _, a, _ = team
    rule = _series(client, org_headers(org), a, weekdays=[1])
    at(TUE + timedelta(days=3))
    r = client.patch(f"{TASKS}/recurring/{rule['id']}", json={"weekdays": [0, 1, 2, 3, 4, 5, 6]}, headers=org_headers(org))
    assert r.status_code == 200, r.text
    assert set(_rows(client, a)) == {"2026-11-03", "2026-11-06"}


def test_skipping_today_and_including_it_again(client, org, team, at):
    _, _, a, _ = team
    rule = _series(client, org_headers(org), a)
    toggle = f"{TASKS}/recurring/{rule['id']}/toggle-date"
    assert client.post(toggle, json={"day": "2026-11-03"}, headers=org_headers(org)).json()["action"] == "excluded"
    assert _rows(client, a) == {}
    assert client.post(toggle, json={"day": "2026-11-03"}, headers=org_headers(org)).json()["action"] == "included"
    assert set(_rows(client, a)) == {"2026-11-03"}


# ---- review -----------------------------------------------------------------------------------------
def test_reject_closes_one_submitted_day(client, org, team, at):
    _, lead, a, b = team
    _series(client, org_headers(org), a)
    task = _rows(client, a)["2026-11-03"]
    url = f"{TASKS}/{task['id']}/review/reject"
    reason = {"admin_remarks": "Wrong size"}
    assert client.post(url, json=reason, headers=lead["headers"]).status_code == 409  # not submitted yet
    _do(client, a, task, "submit", employee_remarks="done")
    assert client.post(url, json={"admin_remarks": "  "}, headers=lead["headers"]).status_code == 422
    assert client.post(url, json=reason, headers=a["headers"]).status_code == 403
    stranger = make_staff(client, org, "TEAM_LEAD", code="RK-X",
                          department_id=_department(client, org, "Other")["id"], team_lead_order=1)
    assert client.post(url, json=reason, headers=stranger["headers"]).status_code == 403

    body = _do(client, lead, task, "review/reject", **reason)
    assert body["status"] == "REJECTED" and body["admin_remarks"] == "Wrong size"
    assert client.post(url, json=reason, headers=lead["headers"]).status_code == 409
    assert client.post(f"{TASKS}/{task['id']}/start", headers=a["headers"]).status_code == 422
    assert set(_rows(client, a, "completed")) == {"2026-11-03"}
    notes = client.get("/api/v1/notifications", headers=a["headers"]).json()
    assert any(n["title"] == "Recurring Task Rejected" for n in (notes["items"] if isinstance(notes, dict) else notes))
    actions = {x["action"] for x in client.get(f"{TASKS}/{task['id']}/activity", headers=lead["headers"]).json()}
    assert "REJECTED" in actions


def test_reject_is_only_for_recurring_and_outcomes_cannot_be_set_by_hand(client, org, team):
    _, _, a, _ = team
    r = client.post(f"{TASKS}/", json={"task_name": "One-off", "assigned_to_employee_id": a["id"]}, headers=org_headers(org))
    task = r.json()
    _do(client, a, task, "submit", employee_remarks="done")
    r = client.post(f"{TASKS}/{task['id']}/review/reject", json={"admin_remarks": "no"}, headers=org_headers(org))
    assert r.status_code == 404
    for status in ("MISSED", "EXPIRED", "REJECTED"):
        assert client.patch(f"{TASKS}/{task['id']}", json={"status": status}, headers=org_headers(org)).status_code == 422


# ---- history and deletion ---------------------------------------------------------------------------
def test_history_shows_the_whole_series_to_those_involved(client, org, team, at):
    _, lead, a, b = team
    rule = _series(client, org_headers(org), a)
    at(TUE + timedelta(days=1))
    assert client.patch(f"{TASKS}/recurring/{rule['id']}", json={"assigned_to_employee_id": b["id"]},
                        headers=org_headers(org)).status_code == 200
    url = f"{TASKS}/recurring/{rule['id']}/history"
    for headers in (org_headers(org), lead["headers"], a["headers"], b["headers"]):
        r = client.get(url, headers=headers)
        assert r.status_code == 200, r.text
        assert [row["generated_for_date"] for row in r.json()] == ["2026-11-04", "2026-11-03"]
    outsider = make_staff(client, org, "EMPLOYEE", code="RK-O")
    assert client.get(url, headers=outsider["headers"]).status_code == 404


def test_delete_removes_the_series_but_keeps_logged_time(client, org, team, at):
    _, _, a, _ = team
    rule = _series(client, org_headers(org), a, start=TUE - timedelta(days=1))
    today = _rows(client, a)["2026-11-03"]
    _do(client, a, today, "start")
    at(TUE, 11)
    _do(client, a, today, "submit", employee_remarks="done")
    assert client.delete(f"{TASKS}/{today['id']}", headers=org_headers(org)).status_code == 204
    at(TUE + timedelta(days=2))
    rows = _rows(client, a)
    assert set(rows) == {"2026-11-03"}  # the missed day is gone, nothing new is created
    assert rows["2026-11-03"]["recurring_source_id"] == rule["id"]
    assert client.get(f"{TASKS}/recurring", headers=org_headers(org)).json() == []
    assert client.get(f"{TASKS}/recurring/{rule['id']}", headers=org_headers(org)).status_code == 404
    assert client.delete(f"{TASKS}/{today['id']}", headers=org_headers(org)).status_code == 409


# ---- weekly KPI -------------------------------------------------------------------------------------
def _normal(client, org, person, due, hours=4, **extra):
    r = client.post(f"{TASKS}/", json={"task_name": "Work", "assigned_to_employee_id": person["id"],
                                       "allotted_time": hours, "due_date": due.isoformat(), **extra}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()


def _week(row, start):
    return next(w for m in row["months"] for w in m["weeks"] if w["week_start"] == start)


def test_weekly_kpi_score_override_and_privacy(client, org, team, at):
    _, _, a, b = team
    done = _normal(client, org, a, TUE)
    _normal(client, org, a, TUE + timedelta(days=1))
    _normal(client, org, b, TUE)
    cancelled = _normal(client, org, a, TUE)
    _do(client, {"headers": org_headers(org)}, cancelled, "cancel")
    _series(client, org_headers(org), a)  # recurring work never counts here
    _do(client, a, done, "start")
    at(TUE, 14)
    _do(client, a, done, "submit", employee_remarks="done")
    _do(client, {"headers": org_headers(org)}, done, "review/approve", quality_of_task="GOOD", rating=4)

    r = client.get(f"{KPI}/normal-weekly", headers=org_headers(org))
    assert r.status_code == 200, r.text
    assert r.json()["available_years"] == [2026, 2025, 2024, 2023]
    assert {row["employee"]["id"] for row in r.json()["data"]} == {a["id"], b["id"]}
    mine = client.get(f"{KPI}/normal-weekly", headers=a["headers"]).json()["data"]
    assert [row["employee"]["id"] for row in mine] == [a["id"]]
    week = mine[0]["current_week"]
    # 4h of 8h = 50% x 40, 1 of 2 tasks = 50% x 30, 4 stars = 80% x 30
    assert (week["hours_percentage"], week["completion_percentage"], week["quality_percentage"]) == (50, 50, 80)
    assert week["percentage"] == week["calculated_percentage"] == 59 and week["outcome"] == "in_progress"
    assert mine[0]["year_summary"]["kpi_percentage"] == 59
    assert mine[0]["year_summary"]["recommended_hike_percentage"] == 0
    # Without any completed task there is no quality part: hours 0% and completion 0% carry the weight.
    other = next(row for row in r.json()["data"] if row["employee"]["id"] == b["id"])
    assert other["current_week"]["quality_percentage"] is None and other["current_week"]["percentage"] == 0

    url, body = f"{KPI}/normal-weekly/override", {"employee_id": a["id"], "week_start": "2026-11-02", "percentage": 100}
    assert client.put(url, json=body, headers=a["headers"]).status_code == 403
    assert client.put(url, json={**body, "week_start": "2026-11-03"}, headers=org_headers(org)).status_code == 422
    assert client.put(url, json={**body, "percentage": 101}, headers=org_headers(org)).status_code == 422
    assert client.put(url, json={**body, "percentage": 75.5}, headers=org_headers(org)).status_code == 200
    assert client.put(url, json=body, headers=org_headers(org)).status_code == 200
    row = client.get(f"{KPI}/normal-weekly", headers=a["headers"]).json()["data"][0]
    assert (row["current_week"]["percentage"], row["current_week"]["calculated_percentage"]) == (100, 59)
    assert row["current_week"]["outcome"] == "met"
    assert next(m for m in row["months"] if m["month"] == "2026-11")["average_percentage"] == 100
    assert _week(row, "2026-11-09")["outcome"] == "upcoming" and _week(row, "2026-10-26")["outcome"] == "no_data"
    params = {"employee_id": a["id"], "week_start": "2026-11-02"}
    assert client.delete(url, params=params, headers=org_headers(org)).status_code == 204
    assert client.get(f"{KPI}/normal-weekly", headers=a["headers"]).json()["data"][0]["current_week"]["percentage"] == 59


def test_a_week_belongs_to_the_month_of_its_thursday(client, org, team, at):
    _, _, a, _ = team
    _normal(client, org, a, date(2026, 10, 1))  # Thursday of the week that starts on 28 September
    _normal(client, org, a, date(2025, 12, 30))  # week of 29 Dec 2025: its Thursday is 1 January 2026
    row = client.get(f"{KPI}/normal-weekly", params={"year": 2026}, headers=a["headers"]).json()["data"][0]
    october = next(m for m in row["months"] if m["month"] == "2026-10")
    assert october["weeks"][0]["week_start"] == "2026-09-28" and october["weeks"][0]["outcome"] == "missed"
    assert row["months"][0]["weeks"][0]["week_start"] == "2025-12-29"
    assert row["months"][0]["weeks"][0]["assigned_tasks"] == 1


# ---- recurring KPI targets --------------------------------------------------------------------------
def test_recurring_targets(client, org, team, at):
    _, lead, a, b = team
    url, admin = f"{KPI}/recurring-targets", org_headers(org)
    body = {"project_name": "Banners", "metric_name": "Approved banners", "employee_id": a["id"],
            "target_month": "2026-12-01", "monthly_target": 2}
    assert client.post(url, json=body, headers=lead["headers"]).status_code == 403
    assert client.post(url, json={**body, "target_month": "2026-11-01"}, headers=admin).status_code == 422
    assert client.post(url, json={**body, "target_month": "2026-12-02"}, headers=admin).status_code == 422
    assert client.post(url, json={**body, "monthly_target": 0}, headers=admin).status_code == 422
    r = client.post(url, json=body, headers=admin)
    assert r.status_code == 201, r.text
    assert r.json()["months"][0]["outcome"] == "upcoming"
    r = client.post(url, json={**body, "project_name": "BANNERS"}, headers=admin)
    assert r.status_code == 409, r.text
    r = client.post(url, json={**body, "target_month": "2027-01-01"}, headers=admin)
    assert len(r.json()["months"]) == 2 and r.json()["target_count"] == 4
    client.post(url, json={**body, "employee_id": b["id"]}, headers=admin)

    first = date(2026, 12, 1)
    at(first)
    _series(client, admin, a, start=first)
    for offset in range(3):
        at(first + timedelta(days=offset))
        task = _rows(client, a)[(first + timedelta(days=offset)).isoformat()]
        _do(client, a, task, "submit", employee_remarks="done")
        if offset == 0:
            _do(client, lead, task, "review/reject", admin_remarks="no")  # a rejected day is not approved work
        else:
            _do(client, lead, task, "review/approve", quality_of_task="GOOD", rating=4)
        rows = client.get(url, headers=a["headers"]).json()
        assert [g["employee"]["id"] for g in rows] == [a["id"]]
        month = rows[0]["months"][0]
        assert month["completed_count"] == offset
        assert month["score_percentage"] == offset * 50
        assert month["incentive_percentage"] == (5 if offset == 2 else 0)
        assert month["outcome"] == ("met" if offset == 2 else "in_progress")
    assert len(client.get(url, headers=admin).json()) == 2

    one = f"{url}/{month['target_id']}"
    assert client.patch(one, json={"is_active": False}, headers=a["headers"]).status_code == 403
    r = client.patch(one, json={"incentive_percentage": 7.5}, headers=admin).json()["months"][0]
    assert (r["incentive_percentage"], r["calculated_incentive_percentage"], r["incentive_is_manual"]) == (7.5, 5, True)
    assert client.patch(one, json={"reset_incentive": True}, headers=admin).json()["months"][0]["incentive_percentage"] == 5
    r = client.patch(one, json={"is_active": False}, headers=admin).json()
    assert r["status"] == "Mixed" and r["months"][0]["outcome"] == "paused"
    assert client.patch(one, json={}, headers=admin).status_code == 422
    assert client.delete(one, headers=admin).status_code == 204
    assert client.patch(one, json={"is_active": True}, headers=admin).status_code == 404


def test_kpi_stays_inside_the_organization(client, org, team):
    from tests.conftest import make_org

    _, _, a, _ = team
    stranger = make_org(client, "kpi-other")
    _normal(client, org, a, TUE)
    r = client.post(f"{KPI}/recurring-targets", json={
        "project_name": "P", "metric_name": "M", "employee_id": a["id"], "target_month": "2026-12-01", "monthly_target": 1,
    }, headers=org_headers(org))
    target = r.json()["id"]
    headers = org_headers(stranger)
    assert client.get(f"{KPI}/normal-weekly", headers=headers).json()["data"] == []
    assert client.get(f"{KPI}/recurring-targets", headers=headers).json() == []
    assert client.delete(f"{KPI}/recurring-targets/{target}", headers=headers).status_code == 404
    assert client.put(f"{KPI}/normal-weekly/override", json={
        "employee_id": a["id"], "week_start": "2026-11-02", "percentage": 1}, headers=headers).status_code == 404


def test_board_returns_the_newest_day_of_each_series(client, org, team, at):
    dept, _, a, b = team
    _series(client, org_headers(org), a, department_id=dept["id"])
    _series(client, org_headers(org), b, department_id=dept["id"])
    _rows(client, a)
    at(TUE + timedelta(days=1))
    _do(client, a, _rows(client, a)["2026-11-04"], "submit", employee_remarks="done")
    at(TUE + timedelta(days=3))

    def board(**params):
        r = client.get(f"{TASKS}/project-tasks", headers=org_headers(org), params={
            "department_id": dept["id"], "mode": "recurring", "all_projects": True, "latest_per_series": True, **params})
        assert r.status_code == 200, r.text
        assert r.json()["total"] == len(r.json()["items"])
        return sorted((t["generated_for_date"], t["status"]) for t in r.json()["items"])

    assert board() == [("2026-11-06", "NOT_STARTED")] * 2
    assert board(bucket="review") == [("2026-11-04", "SUBMITTED")]
    assert board(bucket="completed") == [("2026-11-05", "MISSED")] * 2
    assert board(bucket="completed", status="COMPLETED") == []
    assert board(bucket="completed", status="PAUSED") == []
