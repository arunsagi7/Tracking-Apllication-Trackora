"""Attendance, work sessions and breaks (Step 10).

"Now" is the server clock ``app.core.clock.utcnow``; tests replace it to travel in time.
Calendar used below: 2026-11-02 is a MONDAY, 2026-11-07 a SATURDAY.
Default organization rules (no settings saved): UTC, Mon-Fri, 09:00-18:00, 15 min grace, 4 h half-day.
"""

import threading
import uuid
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.core import clock
from app.database.session import engine
from app.main import app
from tests.conftest import STRONG_PASSWORD, bearer, make_org, make_staff, mint_token, org_headers

BASE = "/api/v1/attendance"
MON = "2026-11-02"
SAT = "2026-11-07"


def at(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=UTC)


@pytest.fixture
def set_now(monkeypatch):
    def _set(value: str) -> None:
        moment = at(value)
        monkeypatch.setattr(clock, "utcnow", lambda: moment)

    return _set


def post(client, path, who):
    return client.post(f"{BASE}/{path}", headers=who["headers"])


def status_of(client, who):
    response = client.get(f"{BASE}/my-status", headers=who["headers"])
    assert response.status_code == 200, response.text
    return response.json()


def configure(client, org, **rules):
    response = client.put(f"{BASE}/settings", json=rules, headers=org_headers(org))
    assert response.status_code == 200, response.text
    return response.json()


def make_department(client, org, name):
    response = client.post("/api/v1/departments/", json={"name": name}, headers=org_headers(org))
    assert response.status_code == 201, response.text
    return response.json()["id"]


@pytest.fixture
def worker(client, org):
    return make_staff(client, org, "EMPLOYEE", code="W-1")


def work_day(client, who, set_now, day, start="09:00", end="17:00", breaks=()):
    """Clock in/out on ``day`` with optional (start, end) breaks. Returns the final status body."""
    set_now(f"{day}T{start}:00")
    assert post(client, "clock-in", who).status_code == 200
    for b_start, b_end in breaks:
        set_now(f"{day}T{b_start}:00")
        assert post(client, "break-start", who).status_code == 200
        set_now(f"{day}T{b_end}:00")
        assert post(client, "break-end", who).status_code == 200
    set_now(f"{day}T{end}:00")
    response = post(client, "clock-out", who)
    assert response.status_code == 200, response.text
    return response.json()


# ---- clock in / out --------------------------------------------------------------
def test_clock_in_success(client, worker, set_now):
    set_now(f"{MON}T09:05:00")
    response = post(client, "clock-in", worker)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["state"] == "WORKING"
    assert body["attendance_date"] == MON
    assert body["attendance_status"] == "PRESENT"
    assert body["allowed_actions"] == {
        "clock_in": False, "clock_out": True, "break_start": True, "break_end": False,
    }
    assert body["first_clock_in"].startswith(f"{MON}T09:05:00")


def test_duplicate_clock_in_rejected(client, worker, set_now):
    set_now(f"{MON}T09:00:00")
    assert post(client, "clock-in", worker).status_code == 200
    again = post(client, "clock-in", worker)
    assert again.status_code == 409
    assert "already clocked in" in again.json()["error"]["message"]


def test_clock_out_success_and_duration(client, worker, set_now):
    body = work_day(client, worker, set_now, MON, "09:00", "17:30")
    assert body["state"] == "CLOCKED_OUT"
    assert body["today_work_seconds"] == 8.5 * 3600
    assert body["attendance_status"] == "PRESENT"
    assert body["allowed_actions"]["clock_in"] is True


def test_clock_out_without_session_rejected(client, worker, set_now):
    set_now(f"{MON}T09:00:00")
    response = post(client, "clock-out", worker)
    assert response.status_code == 409
    assert "not clocked in" in response.json()["error"]["message"]


def test_second_session_same_day_accumulates(client, worker, set_now):
    work_day(client, worker, set_now, MON, "09:00", "13:00")          # 4 h
    set_now(f"{MON}T14:00:00")
    assert post(client, "clock-in", worker).status_code == 200
    set_now(f"{MON}T18:00:00")
    body = post(client, "clock-out", worker).json()                    # +4 h
    assert body["today_work_seconds"] == 8 * 3600
    records = client.get(f"{BASE}/my-sessions", headers=worker["headers"]).json()
    assert records["total"] == 2


# ---- breaks ----------------------------------------------------------------------
def test_break_start_and_end_duration(client, worker, set_now):
    body = work_day(client, worker, set_now, MON, "09:00", "18:00", breaks=[("12:00", "13:00")])
    assert body["today_break_seconds"] == 3600
    assert body["today_work_seconds"] == 8 * 3600  # 9 h gross - 1 h break
    attendance = client.get(f"{BASE}/my-attendance", params={"date_from": MON, "date_to": MON}, headers=worker["headers"])
    row = attendance.json()["items"][0]
    assert row["total_work_seconds"] == 8 * 3600 and row["total_break_seconds"] == 3600


def test_several_breaks_add_up(client, worker, set_now):
    body = work_day(client, worker, set_now, MON, "09:00", "18:00", breaks=[("11:00", "11:15"), ("13:00", "13:45")])
    assert body["today_break_seconds"] == 15 * 60 + 45 * 60
    assert body["today_work_seconds"] == 9 * 3600 - 3600


def test_cannot_start_break_without_session(client, worker, set_now):
    set_now(f"{MON}T10:00:00")
    response = post(client, "break-start", worker)
    assert response.status_code == 409
    assert "Clock in" in response.json()["error"]["message"]


def test_multiple_active_breaks_rejected(client, worker, set_now):
    set_now(f"{MON}T09:00:00")
    post(client, "clock-in", worker)
    set_now(f"{MON}T11:00:00")
    assert post(client, "break-start", worker).status_code == 200
    second = post(client, "break-start", worker)
    assert second.status_code == 409
    assert status_of(client, worker)["state"] == "ON_BREAK"


def test_cannot_end_break_when_none_active(client, worker, set_now):
    set_now(f"{MON}T09:00:00")
    assert post(client, "break-end", worker).status_code == 409
    post(client, "clock-in", worker)
    assert post(client, "break-end", worker).status_code == 409


def test_clock_out_blocked_while_on_break(client, worker, set_now):
    set_now(f"{MON}T09:00:00")
    post(client, "clock-in", worker)
    set_now(f"{MON}T12:00:00")
    post(client, "break-start", worker)
    set_now(f"{MON}T12:30:00")
    blocked = post(client, "clock-out", worker)
    assert blocked.status_code == 409
    assert "break" in blocked.json()["error"]["message"]
    state = status_of(client, worker)
    assert state["state"] == "ON_BREAK" and state["allowed_actions"]["break_end"] is True
    assert state["allowed_actions"]["clock_out"] is False
    assert state["active_break"]["seconds"] == 1800


def test_status_reports_running_time_from_server_clock(client, worker, set_now):
    set_now(f"{MON}T09:00:00")
    post(client, "clock-in", worker)
    set_now(f"{MON}T11:00:00")
    post(client, "break-start", worker)
    set_now(f"{MON}T11:20:00")
    body = status_of(client, worker)
    assert body["active_session"]["work_seconds"] == 2 * 3600       # break time is not work time
    assert body["active_session"]["break_seconds"] == 20 * 60
    assert body["today_break_seconds"] == 20 * 60


# ---- durations, overnight, timezone ----------------------------------------------
def test_session_left_open_overnight_is_closed_at_midnight(client, worker, set_now):
    set_now(f"{MON}T22:00:00")
    post(client, "clock-in", worker)
    set_now("2026-11-03T02:00:00")
    body = status_of(client, worker)
    assert body["state"] == "NOT_CLOCKED_IN" and body["active_session"] is None
    assert body["today_work_seconds"] == 0                      # the new day starts from zero
    assert post(client, "clock-out", worker).status_code == 409  # nothing is open any more
    row = client.get(f"{BASE}/my-attendance", params={"date_from": MON, "date_to": "2026-11-03"}, headers=worker["headers"]).json()
    assert row["total"] == 1
    assert row["items"][0]["attendance_date"] == MON            # belongs to the day it started
    assert row["items"][0]["last_clock_out"].startswith("2026-11-03T00:00:00")
    assert row["items"][0]["total_work_seconds"] == 2 * 3600    # 22:00 -> midnight only
    # the employee can clock in again on the new day
    assert post(client, "clock-in", worker).status_code == 200


def test_break_running_at_midnight_is_ended_with_the_session(client, worker, set_now):
    set_now(f"{MON}T22:00:00")
    post(client, "clock-in", worker)
    set_now(f"{MON}T23:30:00")
    post(client, "break-start", worker)
    set_now("2026-11-03T06:00:00")
    assert status_of(client, worker)["state"] == "NOT_CLOCKED_IN"
    row = client.get(f"{BASE}/my-attendance", params={"date_from": MON, "date_to": MON}, headers=worker["headers"]).json()["items"][0]
    assert row["total_work_seconds"] == 2 * 3600 - 1800 and row["total_break_seconds"] == 1800


def test_session_forgotten_for_days_never_counts_more_than_its_first_day(client, worker, set_now):
    set_now(f"{MON}T10:00:00")
    post(client, "clock-in", worker)
    set_now("2026-11-11T11:00:00")                               # nine days later
    body = status_of(client, worker)
    assert body["state"] == "NOT_CLOCKED_IN" and body["today_work_seconds"] == 0
    row = client.get(f"{BASE}/my-attendance", params={"date_from": MON, "date_to": "2026-11-11"}, headers=worker["headers"]).json()["items"]
    first = next(item for item in row if item["attendance_date"] == MON)
    assert first["total_work_seconds"] == 14 * 3600             # 10:00 -> midnight, never 217 hours


def test_stale_session_uses_the_organization_midnight(client, org, worker, set_now):
    configure(client, org, timezone="Asia/Kolkata")
    set_now("2026-11-03T10:00:00")                               # 15:30 on 3 Nov in India
    post(client, "clock-in", worker)
    set_now("2026-11-03T18:00:00")                               # 23:30 in India: still the same local day
    assert status_of(client, worker)["state"] == "WORKING"
    set_now("2026-11-03T19:00:00")                               # 00:30 on 4 Nov in India
    assert status_of(client, worker)["state"] == "NOT_CLOCKED_IN"
    row = client.get(f"{BASE}/my-attendance", params={"date_from": "2026-11-03", "date_to": "2026-11-03"}, headers=worker["headers"]).json()["items"][0]
    assert row["total_work_seconds"] == int(8.5 * 3600)         # 15:30 -> 24:00 local


def test_admin_views_close_stale_sessions_too(client, org, worker, set_now):
    set_now(f"{MON}T10:00:00")
    post(client, "clock-in", worker)
    set_now("2026-11-04T09:00:00")
    summary = client.get(f"{BASE}/summary", params={"day": MON}, headers=org_headers(org))
    assert summary.status_code == 200, summary.text
    records = client.get(f"{BASE}/", params={"date_from": MON, "date_to": MON}, headers=org_headers(org)).json()["items"]
    mine = next(r for r in records if r["employee_code"] == "W-1")
    assert mine["total_work_seconds"] == 14 * 3600 and mine["last_clock_out"].startswith("2026-11-03T00:00:00")
    assert status_of(client, worker)["state"] == "NOT_CLOCKED_IN"


def test_durations_are_never_negative(client, worker, set_now):
    set_now(f"{MON}T12:00:00")
    post(client, "clock-in", worker)
    set_now(f"{MON}T11:00:00")  # clock moved backwards (e.g. server time correction)
    body = post(client, "clock-out", worker)
    assert body.status_code == 200
    assert body.json()["today_work_seconds"] == 0
    assert client.get(f"{BASE}/my-sessions", headers=worker["headers"]).json()["items"][0]["total_work_seconds"] == 0


def test_attendance_date_uses_organization_timezone(client, org, worker, set_now):
    configure(client, org, timezone="Asia/Kolkata")
    set_now("2026-11-03T20:00:00")  # 01:30 on 4 Nov in India
    body = post(client, "clock-in", worker).json()
    assert body["attendance_date"] == "2026-11-04"
    assert body["timezone"] == "Asia/Kolkata"


def test_late_uses_timezone_and_grace_period(client, org, worker, set_now):
    configure(client, org, timezone="Asia/Kolkata", expected_start_time="09:00:00", grace_period_minutes=15)
    other = make_staff(client, org, "EMPLOYEE", code="W-2")
    set_now(f"{MON}T03:40:00")   # 09:10 in India -> inside the grace period
    assert post(client, "clock-in", worker).json()["attendance_status"] == "PRESENT"
    set_now(f"{MON}T03:50:00")   # 09:20 in India -> late
    assert post(client, "clock-in", other).json()["attendance_status"] == "LATE"


def test_not_late_on_a_non_working_day(client, worker, set_now):
    set_now(f"{SAT}T11:00:00")
    assert post(client, "clock-in", worker).json()["attendance_status"] == "PRESENT"


def test_half_day_when_worked_less_than_minimum(client, org, worker, set_now):
    configure(client, org, half_day_min_hours="4.5")
    body = work_day(client, worker, set_now, MON, "09:00", "13:00")
    assert body["attendance_status"] == "HALF_DAY"
    again = work_day(client, make_staff(client, org, "EMPLOYEE", code="W-9"), set_now, MON, "09:00", "13:30")
    assert again["attendance_status"] == "PRESENT"


def test_late_and_full_day_stays_late(client, worker, set_now):
    body = work_day(client, worker, set_now, MON, "10:30", "18:30")
    assert body["attendance_status"] == "LATE"


# ---- employee identity -----------------------------------------------------------
def test_employee_id_in_request_is_ignored(client, org, worker, set_now):
    victim = make_staff(client, org, "EMPLOYEE", code="V-1")
    set_now(f"{MON}T09:00:00")
    response = client.post(
        f"{BASE}/clock-in", json={"employee_id": victim["id"]}, headers=worker["headers"]
    )
    assert response.status_code == 200
    assert status_of(client, victim)["state"] == "NOT_CLOCKED_IN"
    assert status_of(client, worker)["state"] == "WORKING"


def test_account_without_employee_profile_cannot_clock_in(client, org, headers):
    response = client.post(f"{BASE}/clock-in", headers=headers)  # the registering ADMIN has no profile
    assert response.status_code == 422
    assert "employee profile" in response.json()["error"]["message"]


def test_inactive_employee_cannot_clock_in(client, org, worker, set_now):
    client.put(f"/api/v1/employees/{worker['id']}", json={"employment_status": "INACTIVE"}, headers=org_headers(org))
    set_now(f"{MON}T09:00:00")
    assert post(client, "clock-in", worker).status_code == 403


def test_authentication_required(client):
    for method, path in [("post", "clock-in"), ("post", "clock-out"), ("post", "break-start"),
                         ("post", "break-end"), ("get", "my-status"), ("get", "my-attendance"),
                         ("get", "my-sessions"), ("get", ""), ("get", "summary"), ("get", "settings")]:
        assert getattr(client, method)(f"{BASE}/{path}").status_code == 401, path


def test_employee_cannot_use_admin_endpoints(client, org, worker):
    other = make_staff(client, org, "EMPLOYEE", code="W-5")
    for path in ["", "/summary", "/settings", f"/employee/{other['id']}", f"/{uuid.uuid4()}"]:
        assert client.get(f"{BASE}{path}", headers=worker["headers"]).status_code == 403, path
    assert client.put(f"{BASE}/settings", json={"grace_period_minutes": 5}, headers=worker["headers"]).status_code == 403


def test_my_history_contains_only_my_records(client, org, worker, set_now):
    other = make_staff(client, org, "EMPLOYEE", code="W-6")
    work_day(client, worker, set_now, MON)
    work_day(client, other, set_now, MON)
    mine = client.get(f"{BASE}/my-attendance", params={"date_from": MON, "date_to": MON}, headers=worker["headers"]).json()
    assert [r["employee_id"] for r in mine["items"]] == [worker["id"]]
    sessions = client.get(f"{BASE}/my-sessions", params={"date_from": MON, "date_to": MON}, headers=worker["headers"]).json()
    assert sessions["total"] == 1 and sessions["items"][0]["attendance_date"] == MON


# ---- admin views -----------------------------------------------------------------
def test_admin_sees_the_whole_organization_with_filters(client, org, headers, set_now):
    design = make_department(client, org, "Design")
    people = [
        make_staff(client, org, "EMPLOYEE", code="A-1", department_id=design),
        make_staff(client, org, "EMPLOYEE", code="B-2"),
        make_staff(client, org, "EMPLOYEE", code="C-3"),
    ]
    work_day(client, people[0], set_now, MON, "09:00", "17:00")       # PRESENT
    work_day(client, people[1], set_now, MON, "10:30", "17:00")       # LATE
    work_day(client, people[2], set_now, MON, "09:00", "11:00")       # HALF_DAY
    set_now(f"{MON}T20:00:00")
    everyone = client.get(BASE + "/", params={"date_from": MON}, headers=headers).json()
    assert everyone["total"] == 3
    by_status = lambda s: client.get(BASE + "/", params={"date_from": MON, "status": s}, headers=headers).json()
    assert [r["employee_code"] for r in by_status("LATE")["items"]] == ["B-2"]
    assert [r["employee_code"] for r in by_status("HALF_DAY")["items"]] == ["C-3"]
    in_design = client.get(BASE + "/", params={"date_from": MON, "department_id": design}, headers=headers).json()
    assert [r["employee_code"] for r in in_design["items"]] == ["A-1"]
    assert in_design["items"][0]["department_name"] == "Design"
    found = client.get(BASE + "/", params={"date_from": MON, "search": "c-3"}, headers=headers).json()
    assert found["total"] == 1
    # the date filter
    assert client.get(BASE + "/", params={"date_from": "2026-11-03"}, headers=headers).json()["items"] == []


def test_list_pagination(client, org, headers, set_now):
    for index in range(5):
        work_day(client, make_staff(client, org, "EMPLOYEE", code=f"P-{index}"), set_now, MON)
    set_now(f"{MON}T20:00:00")
    page = client.get(BASE + "/", params={"date_from": MON, "page_size": 2, "page": 3}, headers=headers).json()
    assert page["total"] == 5 and page["pages"] == 3 and len(page["items"]) == 1


def test_detail_includes_sessions_and_breaks(client, org, headers, worker, set_now):
    work_day(client, worker, set_now, MON, "09:00", "18:00", breaks=[("12:00", "12:30")])
    row = client.get(BASE + "/", params={"date_from": MON}, headers=headers).json()["items"][0]
    detail = client.get(f"{BASE}/{row['id']}", headers=headers)
    assert detail.status_code == 200
    body = detail.json()
    assert len(body["sessions"]) == 1 and len(body["sessions"][0]["breaks"]) == 1
    assert body["sessions"][0]["breaks"][0]["duration_seconds"] == 1800
    assert body["total_work_seconds"] == body["sessions"][0]["total_work_seconds"] == 9 * 3600 - 1800


def test_employee_history_for_admin(client, org, headers, worker, set_now):
    work_day(client, worker, set_now, MON)
    set_now("2026-11-03T20:00:00")
    history = client.get(f"{BASE}/employee/{worker['id']}", params={"date_from": MON, "date_to": "2026-11-03"}, headers=headers)
    assert history.status_code == 200
    days = {r["attendance_date"]: r["status"] for r in history.json()["items"]}
    assert days == {MON: "PRESENT", "2026-11-03": "ABSENT"}


def test_range_limit_and_order_validated(client, headers):
    assert client.get(BASE + "/", params={"date_from": "2026-01-01", "date_to": "2026-12-31"}, headers=headers).status_code == 422
    assert client.get(BASE + "/", params={"date_from": "2026-11-05", "date_to": "2026-11-01"}, headers=headers).status_code == 422


# ---- summary and derived absence -------------------------------------------------
def test_summary_counts_and_live_state(client, org, headers, set_now):
    a, b, c, d = (make_staff(client, org, "EMPLOYEE", code=f"S-{i}") for i in range(4))
    work_day(client, a, set_now, MON, "09:00", "17:00")                     # PRESENT, 8h
    set_now(f"{MON}T10:30:00"); post(client, "clock-in", b)                # LATE, still working
    set_now(f"{MON}T11:00:00"); post(client, "clock-in", c)                # working, then break
    set_now(f"{MON}T12:00:00"); post(client, "break-start", c)
    set_now(f"{MON}T12:00:00")
    body = client.get(f"{BASE}/summary", params={"date": MON}, headers=headers).json()
    assert body["total_employees"] == 4
    assert body["present"] == 3 and body["late"] == 2          # b and c clocked in after 09:15
    assert body["working_now"] == 1 and body["on_break"] == 1
    assert body["absent"] == 0 and body["absence_counted"] is False   # cut-off 18:00 not reached
    # a: 8h done; b: 10:30-12:00 = 1.5h running; c: 11:00-12:00 = 1h (break just started)
    assert body["total_work_seconds"] == 8 * 3600 + 5400 + 3600
    set_now(f"{MON}T19:00:00")
    after = client.get(f"{BASE}/summary", params={"date": MON}, headers=headers).json()
    assert after["absence_counted"] is True and after["absent"] == 1   # d never came


def test_absent_is_not_marked_before_the_cutoff(client, org, headers, worker, set_now):
    set_now(f"{MON}T12:00:00")
    today = client.get(BASE + "/", params={"date_from": MON}, headers=headers).json()
    assert today["total"] == 0
    set_now(f"{MON}T18:30:00")
    later = client.get(BASE + "/", params={"date_from": MON}, headers=headers).json()
    assert [r["status"] for r in later["items"]] == ["ABSENT"]
    assert later["items"][0]["is_recorded"] is False and later["items"][0]["id"] is None
    only_absent = client.get(BASE + "/", params={"date_from": MON, "status": "ABSENT"}, headers=headers).json()
    assert only_absent["total"] == 1
    assert client.get(BASE + "/", params={"date_from": MON, "status": "PRESENT"}, headers=headers).json()["total"] == 0


def test_absence_respects_the_organization_timezone_cutoff(client, org, headers, worker, set_now):
    configure(client, org, timezone="Asia/Kolkata", expected_end_time="18:00:00")
    set_now(f"{MON}T11:00:00")   # 16:30 in India: before the 18:00 cut-off even though 11:00 UTC passed 09:00
    assert client.get(BASE + "/", params={"date_from": MON}, headers=headers).json()["total"] == 0
    set_now(f"{MON}T12:45:00")   # 18:15 in India
    assert client.get(BASE + "/", params={"date_from": MON}, headers=headers).json()["total"] == 1


def test_no_absence_on_non_working_days_or_for_inactive_or_future(client, org, headers, worker, set_now):
    set_now("2026-11-09T12:00:00")
    assert client.get(BASE + "/", params={"date_from": SAT}, headers=headers).json()["total"] == 0   # Saturday
    configure(client, org, working_days=[0, 1, 2, 3, 4, 5])
    assert client.get(BASE + "/", params={"date_from": SAT}, headers=headers).json()["total"] == 1   # now a working day
    assert client.get(BASE + "/", params={"date_from": "2026-11-10"}, headers=headers).json()["total"] == 0  # future
    client.put(f"/api/v1/employees/{worker['id']}", json={"employment_status": "INACTIVE"}, headers=org_headers(org))
    assert client.get(BASE + "/", params={"date_from": SAT}, headers=headers).json()["total"] == 0


def test_no_absence_before_joining_date(client, org, headers, set_now):
    staff = make_staff(client, org, "EMPLOYEE", code="J-1")
    client.put(f"/api/v1/employees/{staff['id']}", json={"date_of_joining": "2026-11-03"}, headers=org_headers(org))
    set_now("2026-11-03T20:00:00")
    days = client.get(BASE + "/", params={"date_from": MON, "date_to": "2026-11-03"}, headers=headers).json()["items"]
    assert [d["attendance_date"] for d in days] == ["2026-11-03"]


def test_employee_on_leave_is_derived(client, org, headers, worker, set_now):
    client.put(f"/api/v1/employees/{worker['id']}", json={"employment_status": "ON_LEAVE"}, headers=org_headers(org))
    set_now(f"{MON}T10:00:00")
    rows = client.get(BASE + "/", params={"date_from": MON}, headers=headers).json()["items"]
    assert [r["status"] for r in rows] == ["ON_LEAVE"]
    assert client.get(f"{BASE}/summary", params={"date": MON}, headers=headers).json()["on_leave"] == 1


# ---- manager scope ---------------------------------------------------------------
def test_manager_sees_only_own_department(client, org, set_now):
    design, sales = make_department(client, org, "Design"), make_department(client, org, "Sales")
    manager = make_staff(client, org, "MANAGER", code="M-1", department_id=design)
    mine = make_staff(client, org, "EMPLOYEE", code="D-1", department_id=design)
    theirs = make_staff(client, org, "EMPLOYEE", code="S-1", department_id=sales)
    for person in (mine, theirs):
        work_day(client, person, set_now, MON)
    set_now(f"{MON}T20:00:00")
    listing = client.get(BASE + "/", params={"date_from": MON}, headers=manager["headers"]).json()
    # D-1 worked; the manager (same department) has no record yet that day -> derived ABSENT. S-1 is invisible.
    assert {r["employee_code"]: r["status"] for r in listing["items"]} == {"D-1": "PRESENT", "M-1": "ABSENT"}
    assert client.get(BASE + "/", params={"date_from": MON, "department_id": sales}, headers=manager["headers"]).status_code == 403
    assert client.get(f"{BASE}/employee/{mine['id']}", headers=manager["headers"]).status_code == 200
    assert client.get(f"{BASE}/employee/{theirs['id']}", headers=manager["headers"]).status_code == 404
    other_row = client.get(BASE + "/", params={"date_from": MON}, headers=org_headers(org)).json()["items"]
    theirs_id = next(r["id"] for r in other_row if r["employee_code"] == "S-1")
    assert client.get(f"{BASE}/{theirs_id}", headers=manager["headers"]).status_code == 404
    summary = client.get(f"{BASE}/summary", params={"date": MON}, headers=manager["headers"]).json()
    assert summary["present"] == 1 and summary["total_employees"] == 2   # manager + D-1


def test_manager_without_department_sees_nothing(client, org, worker, set_now):
    manager = make_staff(client, org, "MANAGER", code="M-2")
    work_day(client, worker, set_now, MON)
    assert client.get(BASE + "/", params={"date_from": MON}, headers=manager["headers"]).json()["total"] == 0
    assert client.get(f"{BASE}/summary", params={"date": MON}, headers=manager["headers"]).json()["total_employees"] == 0


def test_manager_can_read_but_not_change_settings(client, org):
    manager = make_staff(client, org, "MANAGER", code="M-3")
    assert client.get(f"{BASE}/settings", headers=manager["headers"]).status_code == 200
    assert client.put(f"{BASE}/settings", json={"grace_period_minutes": 1}, headers=manager["headers"]).status_code == 403


# ---- tenant isolation ------------------------------------------------------------
def test_cross_organization_access_is_rejected(client, org, worker, set_now):
    work_day(client, worker, set_now, MON)
    rival = make_org(client, "rival")
    rival_headers = org_headers(rival)
    mine = client.get(BASE + "/", params={"date_from": MON}, headers=org_headers(org)).json()["items"][0]
    assert client.get(BASE + "/", params={"date_from": MON}, headers=rival_headers).json()["total"] == 0
    assert client.get(f"{BASE}/{mine['id']}", headers=rival_headers).status_code == 404
    assert client.get(f"{BASE}/employee/{worker['id']}", headers=rival_headers).status_code == 404
    assert client.get(f"{BASE}/summary", params={"date": MON}, headers=rival_headers).json()["present"] == 0
    # settings are per organization too
    configure(client, org, timezone="Asia/Kolkata")
    assert client.get(f"{BASE}/settings", headers=rival_headers).json()["timezone"] == "UTC"


# ---- settings --------------------------------------------------------------------
def test_settings_defaults_and_update(client, org, headers):
    defaults = client.get(f"{BASE}/settings", headers=headers).json()
    assert defaults["is_default"] is True and defaults["timezone"] == "UTC"
    assert defaults["working_days"] == [0, 1, 2, 3, 4] and defaults["grace_period_minutes"] == 15
    saved = configure(client, org, timezone="Asia/Kolkata", working_days=[5, 0, 0, 1], half_day_min_hours="3.5")
    assert saved["is_default"] is False and saved["working_days"] == [0, 1, 5] and saved["half_day_min_hours"] == "3.50"
    assert saved["expected_start_time"] == "09:00:00"   # untouched fields keep their value
    assert client.get(f"{BASE}/settings", headers=headers).json()["timezone"] == "Asia/Kolkata"


@pytest.mark.parametrize("payload", [
    {"timezone": "Mars/Olympus"},
    {"working_days": []},
    {"working_days": [7]},
    {"expected_start_time": "18:00:00", "expected_end_time": "09:00:00"},
    {"grace_period_minutes": 500},
    {"half_day_min_hours": "30"},
    {"timezone": None},
    {"organization_id": str(uuid.uuid4())},
])
def test_settings_validation(client, headers, payload):
    assert client.put(f"{BASE}/settings", json=payload, headers=headers).status_code == 422


def test_settings_end_must_follow_existing_start(client, org, headers):
    configure(client, org, expected_start_time="10:00:00", expected_end_time="19:00:00")
    assert client.put(f"{BASE}/settings", json={"expected_end_time": "09:30:00"}, headers=headers).status_code == 422


# ---- integrity -------------------------------------------------------------------
def test_database_rejects_second_active_session(client, org, worker, db_session, set_now):
    set_now(f"{MON}T09:00:00")
    post(client, "clock-in", worker)
    row = db_session.execute(
        text("select id, organization_id, employee_id, attendance_id from work_sessions where employee_id = :e"),
        {"e": uuid.UUID(worker["id"])},
    ).one()
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.execute(
                text("insert into work_sessions (id, organization_id, employee_id, attendance_id, clock_in_at, status)"
                     " values (:id, :o, :e, :a, now(), 'ACTIVE')"),
                {"id": uuid.uuid4(), "o": row.organization_id, "e": row.employee_id, "a": row.attendance_id},
            )


def test_database_rejects_second_active_break_and_negative_durations(client, org, worker, db_session, set_now):
    set_now(f"{MON}T09:00:00")
    post(client, "clock-in", worker)
    post(client, "break-start", worker)
    row = db_session.execute(
        text("select id, organization_id, employee_id from work_sessions where employee_id = :e"),
        {"e": uuid.UUID(worker["id"])},
    ).one()
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.execute(
                text("insert into break_sessions (id, organization_id, employee_id, work_session_id, break_start_at, status)"
                     " values (:id, :o, :e, :w, now(), 'ACTIVE')"),
                {"id": uuid.uuid4(), "o": row.organization_id, "e": row.employee_id, "w": row.id},
            )
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.execute(
                text("update work_sessions set status='COMPLETED', clock_out_at = clock_in_at - interval '1 hour' where id = :i"),
                {"i": row.id},
            )


def test_database_rejects_cross_organization_session(client, org, worker, db_session, set_now):
    set_now(f"{MON}T09:00:00")
    post(client, "clock-in", worker)
    other = make_org(client, "other")
    attendance_id = db_session.execute(
        text("select id from attendance where employee_id = :e"), {"e": uuid.UUID(worker["id"])}
    ).scalar_one()
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.execute(
                text("insert into work_sessions (id, organization_id, employee_id, attendance_id, clock_in_at, status, clock_out_at)"
                     " values (:id, :o, :e, :a, now(), 'COMPLETED', now())"),
                {"id": uuid.uuid4(), "o": uuid.UUID(other["id"]), "e": uuid.UUID(worker["id"]), "a": attendance_id},
            )


def test_employee_with_attendance_cannot_be_deleted(client, org, headers, worker, set_now):
    work_day(client, worker, set_now, MON)
    response = client.delete(f"/api/v1/employees/{worker['id']}", headers=headers)
    assert response.status_code == 409
    assert "Inactive" in response.json()["error"]["message"]
    assert client.get(f"/api/v1/employees/{worker['id']}", headers=headers).status_code == 200
    assert status_of(client, worker)["state"] == "CLOCKED_OUT"   # login still works


# ---- concurrency (real commits, cleaned up afterwards) ---------------------------
def _purge(organization_id: uuid.UUID) -> None:
    with engine.begin() as connection:
        params = {"o": organization_id}
        for statement in (
            "delete from break_sessions where organization_id = :o",
            "delete from work_sessions where organization_id = :o",
            "delete from attendance where organization_id = :o",
            "delete from organization_attendance_settings where organization_id = :o",
            "delete from refresh_tokens where user_id in (select id from users where organization_id = :o)",
            "delete from employees where organization_id = :o",
            "delete from users where organization_id = :o",
            "delete from departments where organization_id = :o",
            "delete from organizations where id = :o",
        ):
            connection.execute(text(statement), params)


def test_concurrent_clock_ins_create_exactly_one_session(_schema_ready):
    slug = f"race-{uuid.uuid4().hex[:8]}"
    with TestClient(app) as http:
        registered = http.post(
            "/api/v1/auth/register",
            json={"organization_name": slug, "organization_slug": slug,
                  "email": f"admin@{slug}.example.com", "password": STRONG_PASSWORD},
        )
        assert registered.status_code == 201, registered.text
        organization_id = uuid.UUID(registered.json()["organization"]["id"])
        try:
            admin_headers = bearer(mint_token(registered.json()["user"]["id"]))
            created = http.post(
                "/api/v1/employees/",
                json={"email": f"e@{slug}.example.com", "employee_code": "RACE-1", "first_name": "Race",
                      "password": STRONG_PASSWORD},
                headers=admin_headers,
            )
            assert created.status_code == 201, created.text
            headers = bearer(mint_token(created.json()["user_id"]))

            results: list[int] = []
            barrier = threading.Barrier(8)

            def attempt() -> None:
                barrier.wait()
                results.append(http.post(f"{BASE}/clock-in", headers=headers).status_code)

            threads = [threading.Thread(target=attempt) for _ in range(8)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
            assert sorted(results) == [200] + [409] * 7, results
            with engine.connect() as connection:
                sessions = connection.execute(
                    text("select count(*) from work_sessions where organization_id = :o"), {"o": organization_id}
                ).scalar_one()
                days = connection.execute(
                    text("select count(*) from attendance where organization_id = :o"), {"o": organization_id}
                ).scalar_one()
            assert (sessions, days) == (1, 1)
        finally:
            _purge(organization_id)
