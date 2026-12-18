"""Board Summary tab + bucket filter.

GET /api/v1/tasks/project-summary returns accurate SQL aggregates for one department+project
(independent of pagination), and GET /api/v1/tasks/project-tasks?bucket=... slices by board bucket.
Role-scoped, organization-isolated.
"""

from tests.conftest import make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

TASKS = "/api/v1/tasks"
DEPTS = "/api/v1/departments"


def _dept(client, org, name):
    r = client.post(f"{DEPTS}/", json={"name": name}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _assign(client, org, worker, project="P", allotted=None):
    body = {"task_name": "T", "assigned_to_employee_id": worker["id"], "project_name": project}
    if allotted is not None:
        body["allotted_time"] = allotted
    r = client.post(f"{TASKS}/", json=body, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_summary_counts_are_accurate(client, org):
    d = _dept(client, org, "Design")
    w = make_staff(client, org, "EMPLOYEE", code="S-1", department_id=d)
    t1 = _assign(client, org, w, allotted=4)          # NOT_STARTED
    _assign(client, org, w, allotted=2)               # NOT_STARTED
    t3 = _assign(client, org, w, allotted=1)          # -> review
    client.post(f"{TASKS}/{t3}/start", headers=w["headers"])
    client.post(f"{TASKS}/{t3}/submit", json={"employee_remarks": "x"}, headers=w["headers"])

    r = client.get(f"{TASKS}/project-summary", params={"department_id": d, "project_name": "P"},
                   headers=org_headers(org))
    assert r.status_code == 200, r.text
    s = r.json()
    assert s["total"] == 3
    assert s["backlog"] == 2
    assert s["in_review"] == 1
    assert s["completed"] == 0
    assert s["allotted_hours"] == 7.0
    # buckets are disjoint and sum to total
    assert s["backlog"] + s["active"] + s["in_review"] + s["completed"] + s["cancelled"] == s["total"]
    assert {row["status"] for row in s["by_status"]}  # has a status breakdown


def test_summary_completion_percentage(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="C-1")
    t = _assign(client, org, w)
    client.post(f"{TASKS}/{t}/start", headers=w["headers"])
    client.post(f"{TASKS}/{t}/submit", json={"employee_remarks": "x"}, headers=w["headers"])
    client.post(f"{TASKS}/{t}/review/approve", json={"quality_of_task": "GOOD"}, headers=org_headers(org))
    s = client.get(f"{TASKS}/project-summary", params={"project_name": "P"}, headers=org_headers(org)).json()
    assert s["total"] == 1
    assert s["completed"] == 1
    assert s["completion_percentage"] == 100.0
    assert any(q["quality"] == "GOOD" for q in s["by_quality"])


def test_bucket_filter_backlog_vs_review(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="B-1")
    _assign(client, org, w)                            # backlog
    t = _assign(client, org, w)
    client.post(f"{TASKS}/{t}/start", headers=w["headers"])
    client.post(f"{TASKS}/{t}/submit", json={"employee_remarks": "x"}, headers=w["headers"])  # review

    backlog = client.get(f"{TASKS}/project-tasks", params={"project_name": "P", "bucket": "backlog"},
                         headers=org_headers(org)).json()
    review = client.get(f"{TASKS}/project-tasks", params={"project_name": "P", "bucket": "review"},
                        headers=org_headers(org)).json()
    assert backlog["total"] == 1
    assert review["total"] == 1
    assert backlog["items"][0]["status"] == "NOT_STARTED"
    assert review["items"][0]["status"] == "SUBMITTED"


def test_summary_manager_scoped(client, org):
    d_a = _dept(client, org, "A")
    d_b = _dept(client, org, "B")
    wa = make_staff(client, org, "EMPLOYEE", code="MA", department_id=d_a)
    _assign(client, org, wa, project="PA")
    mgr = make_staff(client, org, "MANAGER", code="MG", department_id=d_a)
    own = client.get(f"{TASKS}/project-summary", params={"department_id": d_a, "project_name": "PA"},
                     headers=mgr["headers"]).json()
    assert own["total"] == 1
    other = client.get(f"{TASKS}/project-summary", params={"department_id": d_b, "project_name": "PA"},
                       headers=mgr["headers"]).json()
    assert other["total"] == 0


def test_summary_employee_forbidden(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="E-1")
    r = client.get(f"{TASKS}/project-summary", params={"project_name": "P"}, headers=w["headers"])
    assert r.status_code == 403
