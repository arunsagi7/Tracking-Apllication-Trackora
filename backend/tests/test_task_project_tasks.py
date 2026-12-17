"""Board view data source: GET /api/v1/tasks/project-tasks.

Returns one department+project's tasks (the client renders Summary / Board / List from this).
Role-scoped like the task list; organization-isolated; omitting department_id targets the
"No department" bucket (Task.department_id IS NULL).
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


def _assign(client, org, worker, project=None):
    body = {"task_name": "T", "assigned_to_employee_id": worker["id"]}
    if project is not None:
        body["project_name"] = project
    r = client.post(f"{TASKS}/", json=body, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_returns_only_the_requested_project(client, org):
    d = _dept(client, org, "Design")
    w = make_staff(client, org, "EMPLOYEE", code="D-1", department_id=d)
    _assign(client, org, w, project="Alpha")
    _assign(client, org, w, project="Alpha")
    _assign(client, org, w, project="Beta")

    r = client.get(f"{TASKS}/project-tasks", params={"department_id": d, "project_name": "Alpha"},
                   headers=org_headers(org))
    assert r.status_code == 200, r.text
    page = r.json()
    assert page["total"] == 2
    assert {t["project_name"] for t in page["items"]} == {"Alpha"}
    assert all(t["department_id"] == d for t in page["items"])


def test_no_department_bucket_when_department_omitted(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="N-1")  # no department
    _assign(client, org, w)  # project "" , department None
    r = client.get(f"{TASKS}/project-tasks", params={"project_name": ""}, headers=org_headers(org))
    assert r.status_code == 200, r.text
    page = r.json()
    assert page["total"] == 1
    assert page["items"][0]["department_id"] is None


def test_status_filter_applies(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="S-1")
    t1 = _assign(client, org, w, project="P")
    _assign(client, org, w, project="P")
    client.post(f"{TASKS}/{t1}/start", headers=w["headers"])
    client.post(f"{TASKS}/{t1}/submit", json={"employee_remarks": "x"}, headers=w["headers"])

    r = client.get(f"{TASKS}/project-tasks", params={"project_name": "P", "status": "SUBMITTED"},
                   headers=org_headers(org))
    assert r.status_code == 200, r.text
    assert r.json()["total"] == 1


def test_manager_sees_every_department(client, org):
    """MANAGER = HRMS Admin for tasks."""
    d_a = _dept(client, org, "A")
    d_b = _dept(client, org, "B")
    wa = make_staff(client, org, "EMPLOYEE", code="MA-1", department_id=d_a)
    wb = make_staff(client, org, "EMPLOYEE", code="MB-1", department_id=d_b)
    _assign(client, org, wa, project="PA")
    _assign(client, org, wb, project="PB")
    mgr = make_staff(client, org, "MANAGER", code="MM-1", department_id=d_a)

    own = client.get(f"{TASKS}/project-tasks", params={"department_id": d_a, "project_name": "PA"},
                     headers=mgr["headers"])
    assert own.json()["total"] == 1
    other = client.get(f"{TASKS}/project-tasks", params={"department_id": d_b, "project_name": "PB"},
                       headers=mgr["headers"])
    assert other.json()["total"] == 1


def test_organization_isolated(client):
    org1 = make_org(client, "one")
    org2 = make_org(client, "two")
    w1 = make_staff(client, org1, "EMPLOYEE", code="I-1")
    _assign(client, org1, w1, project="X")
    r = client.get(f"{TASKS}/project-tasks", params={"project_name": "X"}, headers=org_headers(org2))
    assert r.json()["total"] == 0


def test_employee_cannot_read_board(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="E-9")
    r = client.get(f"{TASKS}/project-tasks", params={"project_name": "P"}, headers=w["headers"])
    assert r.status_code == 403


def test_project_tasks_include_creator_approver_attachments_and_inline_updates(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="P-1")
    tid = _assign(client, org, w, project="Board")

    # Inline status/due_date set & clear via PATCH
    patched = client.patch(
        f"{TASKS}/{tid}",
        json={"due_date": "2026-12-20", "status": "IN_PROGRESS"},
        headers=org_headers(org),
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["due_date"] == "2026-12-20"
    assert patched.json()["status"] == "IN_PROGRESS"
    assert patched.json()["created_by_name"] is not None

    cleared = client.patch(
        f"{TASKS}/{tid}",
        json={"due_date": None, "status": "NOT_STARTED"},
        headers=org_headers(org),
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["due_date"] is None
    assert cleared.json()["status"] == "NOT_STARTED"

    # Submit with attachment, check review & completed project-tasks metadata
    client.post(f"{TASKS}/{tid}/start", headers=w["headers"])
    client.post(
        f"{TASKS}/{tid}/attachments",
        json={"filename": "proof.txt", "content_base64": "aGVsbG8=", "content_type": "text/plain"},
        headers=w["headers"],
    )
    client.post(f"{TASKS}/{tid}/submit", json={"employee_remarks": "ready"}, headers=w["headers"])

    rev = client.get(f"{TASKS}/project-tasks", params={"project_name": "Board", "bucket": "review"}, headers=org_headers(org))
    assert rev.status_code == 200
    assert rev.json()["total"] == 1
    rev_item = rev.json()["items"][0]
    assert len(rev_item["attachments"]) == 1
    assert rev_item["attachments"][0]["filename"] == "proof.txt"

    client.post(
        f"{TASKS}/{tid}/review/approve",
        json={"quality_of_task": "GOOD", "rating": 4, "admin_remarks": "LGTM"},
        headers=org_headers(org),
    )
    done = client.get(f"{TASKS}/project-tasks", params={"project_name": "Board", "bucket": "completed"}, headers=org_headers(org))
    assert done.status_code == 200
    assert done.json()["total"] == 1
    done_item = done.json()["items"][0]
    assert done_item["approved_by_name"] is not None
    assert done_item["created_by_name"] is not None
    assert done_item["rating"] == 4
