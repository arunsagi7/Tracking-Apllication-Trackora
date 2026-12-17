"""Task dashboard backend (HRMS port, Phase B11).

Capacity metrics on the task reports, the active-session pause block, and the daily-timeline /
assigned-hours chart endpoints. All additive — existing task behaviour is unchanged. Capacity is
derived from the organization's attendance settings (default: Mon–Fri, 09:00–18:00 → 9h/day).
"""

from datetime import datetime, timezone

from tests.conftest import make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

TASKS = "/api/v1/tasks"


def _assign(client, org, worker, allotted=None) -> str:
    body = {"task_name": "T", "assigned_to_employee_id": worker["id"]}
    if allotted is not None:
        body["allotted_time"] = allotted
    r = client.post(f"{TASKS}/", json=body, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_admin_report_has_capacity_metrics(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="C-1")
    _assign(client, org, w, allotted=8)
    summary = client.get(f"{TASKS}/reports", headers=org_headers(org)).json()["summary"]
    for key in (
        "monthly_assigned_hours", "monthly_working_hours", "monthly_working_days",
        "monthly_capacity_percentage", "month_name",
    ):
        assert key in summary
    assert summary["monthly_working_days"] > 0
    # Production schedule is 8h/day, Mon–Sat (6 days), Sunday off.
    assert summary["monthly_working_hours"] == round(summary["monthly_working_days"] * 8.0, 1)
    assert summary["monthly_assigned_hours"] >= 8.0
    assert isinstance(summary["month_name"], str) and summary["month_name"]


def test_my_report_has_capacity_metrics(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="C-2")
    _assign(client, org, w, allotted=5)
    summary = client.get(f"{TASKS}/reports/mine", headers=w["headers"]).json()["summary"]
    assert summary["monthly_assigned_hours"] >= 5.0
    assert summary["monthly_working_hours"] > 0


def test_active_session_reports_pause(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="C-3")
    tid = _assign(client, org, w)
    client.post(f"{TASKS}/{tid}/start", headers=w["headers"])

    running = client.get(f"{TASKS}/active-session", headers=w["headers"]).json()
    assert running["active"] is True
    assert running["active_pause"] is None

    client.post(f"{TASKS}/{tid}/pause", json={}, headers=w["headers"])
    paused = client.get(f"{TASKS}/active-session", headers=w["headers"]).json()
    assert paused["active"] is False
    assert paused["active_pause"] is not None
    assert paused["active_pause"]["task_id"] == tid
    assert paused["active_pause"]["pause_type"] in ("BREAK", "ANOTHER_REASON")

    client.post(f"{TASKS}/{tid}/resume", headers=w["headers"])
    resumed = client.get(f"{TASKS}/active-session", headers=w["headers"]).json()
    assert resumed["active"] is True
    assert resumed["active_pause"] is None


def test_daily_timeline_shape(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="C-4")
    points = client.get(f"{TASKS}/reports/daily-timeline?days=7", headers=w["headers"]).json()
    assert len(points) == 7
    # Default org time zone is UTC, so the last day is today in UTC.
    assert points[-1]["date"] == datetime.now(timezone.utc).date().isoformat()
    assert all(p["work_seconds"] >= 0 and p["break_seconds"] >= 0 for p in points)
    # Dates are consecutive and ascending.
    dates = [p["date"] for p in points]
    assert dates == sorted(dates)


def test_assigned_hours_shape_and_values(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="C-5")
    _assign(client, org, w, allotted=8)
    points = client.get(f"{TASKS}/reports/assigned-hours?days=7", headers=w["headers"]).json()
    assert len(points) == 7
    today = points[-1]
    assert today["assigned_hours"] >= 8.0
    # Capacity is 8h on a working day (Mon–Sat), 0 on Sunday.
    assert today["capacity_hours"] in (0.0, 8.0)


def test_timeline_scope_denied_for_other_employee(client, org):
    w1 = make_staff(client, org, "EMPLOYEE", code="C-6")
    w2 = make_staff(client, org, "EMPLOYEE", code="C-7")
    r = client.get(f"{TASKS}/reports/daily-timeline?employee_id={w2['id']}", headers=w1["headers"])
    assert r.status_code == 404


def test_admin_can_scope_to_employee(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="C-8")
    r = client.get(f"{TASKS}/reports/assigned-hours?employee_id={w['id']}", headers=org_headers(org))
    assert r.status_code == 200
    assert len(r.json()) == 7


def test_weekly_allocation_six_day_eight_hour_schedule(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="C-9")
    r = client.get(f"{TASKS}/reports/weekly-allocation?week_date=2026-12-11", headers=org_headers(org))
    assert r.status_code == 200
    data = r.json()
    assert data["total_working_days"] == 6
    assert data["total_week_capacity_hours"] == 48.0 * data["active_employee_count"]
    assert data["month_working_days"] == 27
    assert data["month_capacity_hours"] == 216.0 * data["active_employee_count"]
    sunday = next(d for d in data["days"] if d["day_name"] == "Sun")
    saturday = next(d for d in data["days"] if d["day_name"] == "Sat")
    assert sunday["is_working_day"] is False
    assert sunday["target_hours"] == 0.0
    assert saturday["is_working_day"] is True
    assert saturday["target_hours"] == 8.0
    assert w["id"] in {e["id"] for e in data["employees"]}


def test_work_timeline_records_sessions_and_pauses(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="C-10")
    tid = _assign(client, org, w)
    client.post(f"{TASKS}/{tid}/start", headers=w["headers"])
    client.post(
        f"{TASKS}/{tid}/pause",
        json={"pause_type": "BREAK", "break_option": "15_mins", "break_duration_minutes": 15},
        headers=w["headers"],
    )
    client.post(f"{TASKS}/{tid}/resume", headers=w["headers"])

    today_str = datetime.now(timezone.utc).date().isoformat()
    admin_res = client.get(
        f"{TASKS}/reports/work-timeline?date={today_str}&tz_offset=0",
        headers=org_headers(org),
    )
    assert admin_res.status_code == 200, admin_res.text
    admin_data = admin_res.json()
    assert admin_data["view_type"] == "all_employees"
    assert admin_data["office_schedule"]["target_work_hours"] == 8.0
    emp_entry = next(e for e in admin_data["employees"] if e["actor_id"] == w["id"])
    assert len(emp_entry["events"]) >= 3
    event_types = {ev["type"] for ev in emp_entry["events"]}
    assert {"work", "break"}.issubset(event_types)

    emp_week_res = client.get(
        f"{TASKS}/reports/work-timeline?date={today_str}&mode=week&tz_offset=0",
        headers=w["headers"],
    )
    assert emp_week_res.status_code == 200
    assert emp_week_res.json()["view_type"] == "week"
    assert len(emp_week_res.json()["days"]) == 7

    other = make_staff(client, org, "EMPLOYEE", code="C-11")
    denied = client.get(
        f"{TASKS}/reports/work-timeline?employee_id={other['id']}",
        headers=w["headers"],
    )
    assert denied.status_code == 404
