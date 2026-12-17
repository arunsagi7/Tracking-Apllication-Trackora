"""Trello view data source: GET /api/v1/tasks/department-tasks.

All of a department's tasks across projects (the client groups them into project columns).
Role-scoped like the rest of the board; organization-isolated.
"""

from tests.conftest import make_org, make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

TASKS = "/api/v1/tasks"
DEPTS = "/api/v1/departments"


def _dept(client, org, name):
    r = client.post(f"{DEPTS}/", json={"name": name}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _assign(client, org, worker, project="P"):
    r = client.post(f"{TASKS}/", json={"task_name": "T", "assigned_to_employee_id": worker["id"], "project_name": project},
                    headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_returns_all_department_tasks_across_projects(client, org):
    d = _dept(client, org, "Design")
    w = make_staff(client, org, "EMPLOYEE", code="D-1", department_id=d)
    _assign(client, org, w, "Alpha")
    _assign(client, org, w, "Alpha")
    _assign(client, org, w, "Beta")
    r = client.get(f"{TASKS}/department-tasks", params={"department_id": d}, headers=org_headers(org))
    assert r.status_code == 200, r.text
    page = r.json()
    assert page["total"] == 3
    assert {t["project_name"] for t in page["items"]} == {"Alpha", "Beta"}


def test_bucket_filter(client, org):
    d = _dept(client, org, "Eng")
    w = make_staff(client, org, "EMPLOYEE", code="E-1", department_id=d)
    _assign(client, org, w, "P")
    t = _assign(client, org, w, "P")
    client.post(f"{TASKS}/{t}/start", headers=w["headers"])
    client.post(f"{TASKS}/{t}/submit", json={"employee_remarks": "x"}, headers=w["headers"])
    review = client.get(f"{TASKS}/department-tasks", params={"department_id": d, "bucket": "review"},
                        headers=org_headers(org)).json()
    assert review["total"] == 1


def test_manager_sees_every_department(client, org):
    """MANAGER = HRMS Admin for tasks."""
    d_a = _dept(client, org, "A")
    d_b = _dept(client, org, "B")
    wa = make_staff(client, org, "EMPLOYEE", code="A-1", department_id=d_a)
    wb = make_staff(client, org, "EMPLOYEE", code="B-1", department_id=d_b)
    _assign(client, org, wa, "PA")
    _assign(client, org, wb, "PB")
    mgr = make_staff(client, org, "MANAGER", code="M-1", department_id=d_a)
    assert client.get(f"{TASKS}/department-tasks", params={"department_id": d_a}, headers=mgr["headers"]).json()["total"] == 1
    assert client.get(f"{TASKS}/department-tasks", params={"department_id": d_b}, headers=mgr["headers"]).json()["total"] == 1


def test_org_isolated(client):
    o1 = make_org(client, "one"); o2 = make_org(client, "two")
    d = _dept(client, o1, "X")
    w = make_staff(client, o1, "EMPLOYEE", code="X-1", department_id=d)
    _assign(client, o1, w, "P")
    assert client.get(f"{TASKS}/department-tasks", params={"department_id": d}, headers=org_headers(o2)).json()["total"] == 0


def test_employee_forbidden(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="E-9")
    assert client.get(f"{TASKS}/department-tasks", headers=w["headers"]).status_code == 403
