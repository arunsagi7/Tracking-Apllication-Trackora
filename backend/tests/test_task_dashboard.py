"""Task dashboard backend (HRMS port, Phase B11).

Capacity metrics on the task reports, the active-session pause block, and the daily-timeline /
assigned-hours chart endpoints. All additive — existing task behaviour is unchanged. Capacity is
derived from the organization's attendance settings (default: Mon–Fri, 09:00–18:00 → 9h/day).
"""

from datetime import datetime, timezone

from tests.conftest import make_staff, org_headers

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
    # Default window is 9h/day; working hours must equal working days * 9.
    assert summary["monthly_working_hours"] == round(summary["monthly_working_days"] * 9.0, 1)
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
    # Capacity is 9h on a working day, 0 on a non-working day.
    assert today["capacity_hours"] in (0.0, 9.0)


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
