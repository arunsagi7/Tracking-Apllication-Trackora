"""Task reports (HRMS port, Phase B9): admin/manager summary + breakdowns, employee summary."""

from tests.conftest import make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

BASE = "/api/v1/tasks"


def make_dept(client, org, name):
    return client.post("/api/v1/departments/", json={"name": name}, headers=org_headers(org)).json()["id"]


def make_task(client, org, aid, **ov):
    body = {"task_name": "T", "assigned_to_employee_id": aid}
    body.update(ov)
    return client.post(f"{BASE}/", json=body, headers=org_headers(org)).json()["id"]


def complete(client, org, w, tid):
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "d"}, headers=w["headers"])
    client.post(f"{BASE}/{tid}/review/approve", json={"quality_of_task": "GOOD", "rating": 4}, headers=org_headers(org))


def test_admin_report_summary_and_breakdowns(client, org):
    dept = make_dept(client, org, "Design")
    w = make_staff(client, org, "EMPLOYEE", code="W-1", department_id=dept)
    t1 = make_task(client, org, w["id"])
    make_task(client, org, w["id"])
    complete(client, org, w, t1)

    rep = client.get(f"{BASE}/reports", headers=org_headers(org)).json()
    s = rep["summary"]
    assert s["total_tasks"] == 2 and s["completed"] == 1
    assert s["completion_rate"] == 50.0
    assert s["avg_rating"] == 4.0

    statuses = {b["status"]: b["count"] for b in rep["by_status"]}
    assert statuses.get("COMPLETED") == 1 and statuses.get("NOT_STARTED") == 1
    assert any(e["code"] == "W-1" and e["count"] == 2 for e in rep["by_employee"])
    assert any(d["name"] == "Design" and d["count"] == 2 for d in rep["by_department"])


def test_report_status_filter(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    t1 = make_task(client, org, w["id"])
    complete(client, org, w, t1)
    make_task(client, org, w["id"])
    rep = client.get(f"{BASE}/reports?status=COMPLETED", headers=org_headers(org)).json()
    assert rep["summary"]["total_tasks"] == 1


def test_overdue_counted(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    make_task(client, org, w["id"], due_date="2020-01-01")
    rep = client.get(f"{BASE}/reports", headers=org_headers(org)).json()
    assert rep["summary"]["overdue"] == 1


def test_my_report(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    t1 = make_task(client, org, w["id"])
    complete(client, org, w, t1)
    rep = client.get(f"{BASE}/reports/mine", headers=w["headers"]).json()
    assert rep["summary"]["total_tasks"] == 1 and rep["summary"]["completed"] == 1
    assert any(q["quality"] == "GOOD" for q in rep["by_quality"])


def test_employee_cannot_access_admin_report(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    assert client.get(f"{BASE}/reports", headers=w["headers"]).status_code == 403


def test_manager_report_covers_every_department(client, org):
    """MANAGER = HRMS Admin for tasks."""
    dx = make_dept(client, org, "Design")
    dy = make_dept(client, org, "Engineering")
    mgr = make_staff(client, org, "MANAGER", code="M-X", department_id=dx)
    ex = make_staff(client, org, "EMPLOYEE", code="E-X", department_id=dx)
    ey = make_staff(client, org, "EMPLOYEE", code="E-Y", department_id=dy)
    make_task(client, org, ex["id"])
    make_task(client, org, ey["id"])
    rep = client.get(f"{BASE}/reports", headers=mgr["headers"]).json()
    assert rep["summary"]["total_tasks"] == 2


def test_admin_report_includes_tasks_and_employee_options(client, org):
    dept = make_dept(client, org, "Tech")
    w1 = make_staff(client, org, "EMPLOYEE", code="W-10", department_id=dept)
    w2 = make_staff(client, org, "EMPLOYEE", code="W-11", department_id=dept)
    t1 = make_task(client, org, w1["id"], task_name="High priority job", priority="HIGH", allotted_time=2.0)
    make_task(client, org, w2["id"], task_name="Low priority job", priority="LOW", allotted_time=1.0)
    complete(client, org, w1, t1)

    rep = client.get(f"{BASE}/reports", headers=org_headers(org)).json()
    assert len(rep["tasks"]) == 2
    assert {e["id"] for e in rep["employees"]} >= {w1["id"], w2["id"]}
    high_task = next(t for t in rep["tasks"] if t["id"] == t1)
    assert high_task["task_name"] == "High priority job"
    assert high_task["quality_of_task"] == "GOOD"
    assert high_task["rating"] == 4

    filtered = client.get(f"{BASE}/reports?priority=HIGH", headers=org_headers(org)).json()
    assert filtered["summary"]["total_tasks"] == 1
    assert filtered["tasks"][0]["id"] == t1
