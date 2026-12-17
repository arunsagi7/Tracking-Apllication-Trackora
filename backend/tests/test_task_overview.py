"""Task Management · Projects/Boards overview (department→project rollup).

GET /api/v1/tasks/overview — the landing payload for the new Task Management area.
Role-scoped exactly like the task list (ADMIN, MANAGER and SUPER_ADMIN: whole org),
always organization-isolated, and additive (no existing task behaviour changes). Buckets are
disjoint and sum to task_count.
"""

from tests.conftest import make_org, make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

TASKS = "/api/v1/tasks"
DEPTS = "/api/v1/departments"


def _dept(client, org, name: str) -> str:
    r = client.post(f"{DEPTS}/", json={"name": name}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _assign(client, org, worker, project: str | None = None) -> str:
    body = {"task_name": "T", "assigned_to_employee_id": worker["id"]}
    if project is not None:
        body["project_name"] = project
    r = client.post(f"{TASKS}/", json=body, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _overview(client, headers) -> dict:
    r = client.get(f"{TASKS}/overview", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def test_empty_org_overview_is_zeroed(client, org):
    ov = _overview(client, org_headers(org))
    assert ov["department_count"] == 0
    assert ov["project_count"] == 0
    assert ov["task_count"] == 0
    assert ov["departments"] == []


def test_groups_by_department_then_project(client, org):
    d_fin = _dept(client, org, "Finance")
    w1 = make_staff(client, org, "EMPLOYEE", code="F-1", department_id=d_fin)
    w2 = make_staff(client, org, "EMPLOYEE", code="F-2", department_id=d_fin)
    _assign(client, org, w1, project="Alpha")
    _assign(client, org, w1, project="Alpha")
    _assign(client, org, w2, project="Beta")

    ov = _overview(client, org_headers(org))
    assert ov["department_count"] == 1
    assert ov["task_count"] == 3
    assert ov["project_count"] == 2

    dept = ov["departments"][0]
    assert dept["department_name"] == "Finance"
    assert dept["department_id"] == d_fin
    assert dept["task_count"] == 3
    projects = {p["project_name"]: p for p in dept["projects"]}
    assert projects["Alpha"]["task_count"] == 2
    assert projects["Beta"]["task_count"] == 1


def test_buckets_are_disjoint_and_sum_to_task_count(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="B-1")
    t1 = _assign(client, org, w, project="P")       # NOT_STARTED
    _assign(client, org, w, project="P")            # NOT_STARTED
    # Move t1 to review: start -> submit.
    client.post(f"{TASKS}/{t1}/start", headers=w["headers"])
    client.post(f"{TASKS}/{t1}/submit", json={"employee_remarks": "done"}, headers=w["headers"])

    ov = _overview(client, org_headers(org))
    dept = ov["departments"][0]
    proj = dept["projects"][0]
    assert proj["task_count"] == 2
    assert proj["not_started"] == 1
    assert proj["in_review"] == 1
    bucket_sum = (
        proj["not_started"] + proj["in_progress"] + proj["in_review"]
        + proj["completed"] + proj["on_hold"] + proj["cancelled"]
    )
    assert bucket_sum == proj["task_count"]


def test_empty_project_name_is_its_own_bucket(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="G-1")
    _assign(client, org, w)  # no project_name -> ""
    ov = _overview(client, org_headers(org))
    names = [p["project_name"] for p in ov["departments"][0]["projects"]]
    assert "" in names


def test_manager_sees_every_department(client, org):
    """MANAGER = HRMS Admin for tasks: the overview covers the whole organization."""
    d_a = _dept(client, org, "Dept A")
    d_b = _dept(client, org, "Dept B")
    wa = make_staff(client, org, "EMPLOYEE", code="A-1", department_id=d_a)
    wb = make_staff(client, org, "EMPLOYEE", code="B-9", department_id=d_b)
    _assign(client, org, wa, project="PA")
    _assign(client, org, wb, project="PB")
    mgr = make_staff(client, org, "MANAGER", code="M-1", department_id=d_a)

    ov = _overview(client, mgr["headers"])
    assert {d["department_id"] for d in ov["departments"]} >= {d_a, d_b}
    assert ov["task_count"] == 2


def test_overview_is_organization_isolated(client):
    org1 = make_org(client, "one")
    org2 = make_org(client, "two")
    w1 = make_staff(client, org1, "EMPLOYEE", code="O1-1")
    _assign(client, org1, w1, project="X")

    ov2 = _overview(client, org_headers(org2))
    assert ov2["task_count"] == 0
    assert ov2["departments"] == []


def test_employee_cannot_read_overview(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="E-1")
    r = client.get(f"{TASKS}/overview", headers=w["headers"])
    assert r.status_code == 403
