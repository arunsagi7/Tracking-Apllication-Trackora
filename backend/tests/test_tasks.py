"""Tasks (HRMS port, Phase B1): create/assign, auto IDs, lifecycle, review, RBAC, tenant isolation.

Fixtures come from conftest (make_org, make_staff, org_headers).
"""

from tests.conftest import make_org, make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

BASE = "/api/v1/tasks"


def make_department(client, org, name):
    r = client.post("/api/v1/departments/", json={"name": name}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def create_task(client, headers, assignee_id, **overrides):
    body = {"task_name": "Build report", "assigned_to_employee_id": assignee_id,
            "priority": "HIGH", "allotted_time": 4}
    body.update(overrides)
    return client.post(f"{BASE}/", json=body, headers=headers)


# ---- create & assign -------------------------------------------------------------------

def test_admin_creates_and_assigns(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    r = create_task(client, org_headers(org), worker["id"])
    assert r.status_code == 201, r.text
    b = r.json()
    assert b["status"] == "NOT_STARTED"
    assert b["task_code"] == "NTASK-1"
    assert b["assignee_code"] == "W-1"
    assert b["assignee_name"]
    assert b["priority"] == "HIGH"
    assert b["allotted_time"] == 4


def test_task_codes_increment_and_sub_code_from_department(client, org):
    dept = make_department(client, org, "Finance")
    w1 = make_staff(client, org, "EMPLOYEE", code="F-1", department_id=dept)
    w2 = make_staff(client, org, "EMPLOYEE", code="F-2", department_id=dept)
    b1 = create_task(client, org_headers(org), w1["id"]).json()
    b2 = create_task(client, org_headers(org), w2["id"]).json()
    assert b1["task_code"] == "NTASK-1" and b2["task_code"] == "NTASK-2"
    assert b1["department_name"] == "Finance"
    assert b1["sub_task_code"] == "NF-1" and b2["sub_task_code"] == "NF-2"


def test_employee_without_department_has_no_sub_code(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    b = create_task(client, org_headers(org), worker["id"]).json()
    assert b["sub_task_code"] is None
    assert b["department_id"] is None


# ---- employee lifecycle ----------------------------------------------------------------

def test_full_lifecycle_start_submit_approve(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]

    mine = client.get(f"{BASE}/mine", headers=worker["headers"]).json()
    assert mine["total"] == 1

    started = client.post(f"{BASE}/{tid}/start", headers=worker["headers"])
    assert started.status_code == 200 and started.json()["status"] == "IN_PROGRESS"

    submitted = client.post(f"{BASE}/{tid}/submit",
                            json={"task_sheet_link": "http://sheet", "employee_remarks": "done"},
                            headers=worker["headers"])
    assert submitted.status_code == 200
    assert submitted.json()["status"] == "SUBMITTED"
    assert submitted.json()["submitted_date"] is not None

    approved = client.post(f"{BASE}/{tid}/review/approve",
                           json={"quality_of_task": "GOOD", "rating": 5, "admin_remarks": "nice"},
                           headers=org_headers(org))
    assert approved.status_code == 200, approved.text
    b = approved.json()
    assert b["status"] == "COMPLETED"
    assert b["quality_of_task"] == "GOOD" and b["rating"] == 5
    assert b["reviewed_by_user_id"] is not None and b["reviewed_date"] is not None


def test_rework_loop(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]
    client.post(f"{BASE}/{tid}/start", headers=worker["headers"])
    client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "done"}, headers=worker["headers"])

    rework = client.post(f"{BASE}/{tid}/review/rework",
                         json={"admin_remarks": "fix the totals"}, headers=org_headers(org))
    assert rework.status_code == 200
    assert rework.json()["status"] == "REWORK_NEEDED"
    assert rework.json()["rework_count"] == 1

    client.post(f"{BASE}/{tid}/start", headers=worker["headers"])
    resub = client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "done"}, headers=worker["headers"])
    assert resub.json()["status"] == "RESUBMITTED"

    approved = client.post(f"{BASE}/{tid}/review/approve",
                           json={"quality_of_task": "EXCELLENT"}, headers=org_headers(org))
    assert approved.status_code == 200 and approved.json()["status"] == "COMPLETED"


def test_submit_allowed_from_not_started_but_not_after_completion(client, org):
    """HRMS: work can be submitted straight from NOT_STARTED; a completed task cannot be submitted again."""
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]
    assert client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "done"}, headers=worker["headers"]).status_code == 200
    client.post(f"{BASE}/{tid}/review/approve", json={"quality_of_task": "GOOD"}, headers=org_headers(org))
    assert client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "again"}, headers=worker["headers"]).status_code == 422


def test_cannot_approve_unsubmitted(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]
    r = client.post(f"{BASE}/{tid}/review/approve", json={"quality_of_task": "GOOD"}, headers=org_headers(org))
    assert r.status_code == 409


def test_start_by_non_assignee_is_hidden(client, org):
    w1 = make_staff(client, org, "EMPLOYEE", code="W-1")
    w2 = make_staff(client, org, "EMPLOYEE", code="W-2")
    tid = create_task(client, org_headers(org), w1["id"]).json()["id"]
    assert client.post(f"{BASE}/{tid}/start", headers=w2["headers"]).status_code == 404


# ---- hold / cancel ---------------------------------------------------------------------

def test_hold_and_release(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]
    held = client.post(f"{BASE}/{tid}/hold", headers=org_headers(org))
    assert held.status_code == 200 and held.json()["status"] == "ON_HOLD"
    assert held.json()["status_before_hold"] == "NOT_STARTED"
    released = client.post(f"{BASE}/{tid}/release-hold", headers=org_headers(org))
    assert released.status_code == 200 and released.json()["status"] == "NOT_STARTED"
    assert released.json()["status_before_hold"] is None


def test_cancel(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]
    r = client.post(f"{BASE}/{tid}/cancel", json={"cancel_reason": "no longer needed"}, headers=org_headers(org))
    assert r.status_code == 200
    assert r.json()["status"] == "CANCELLED" and r.json()["cancel_reason"] == "no longer needed"


# ---- RBAC ------------------------------------------------------------------------------

def test_employee_can_create_only_for_themselves(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    other = make_staff(client, org, "EMPLOYEE", code="W-2")
    assert create_task(client, worker["headers"], worker["id"]).status_code == 201
    # HRMS: a personal-workspace task always belongs to its creator, whatever assignee was sent.
    forced = create_task(client, worker["headers"], other["id"])
    assert forced.status_code == 201 and forced.json()["assigned_to_employee_id"] == worker["id"]


def test_employee_cannot_review(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]
    assert client.get(f"{BASE}/", headers=worker["headers"]).status_code == 403
    assert client.post(f"{BASE}/{tid}/review/approve", json={"quality_of_task": "GOOD"},
                       headers=worker["headers"]).status_code == 403


# ---- tenant isolation ------------------------------------------------------------------

def test_tenant_isolation(client):
    org_a = make_org(client, "a")
    org_b = make_org(client, "b")
    worker_a = make_staff(client, org_a, "EMPLOYEE", code="A-1")
    tid = create_task(client, org_headers(org_a), worker_a["id"]).json()["id"]

    assert client.get(f"{BASE}/", headers=org_headers(org_b)).json()["total"] == 0
    assert client.get(f"{BASE}/{tid}", headers=org_headers(org_b)).status_code == 404
    assert client.post(f"{BASE}/{tid}/cancel", json={}, headers=org_headers(org_b)).status_code == 404


# ---- manager scoped to own department --------------------------------------------------

def test_manager_has_admin_task_permissions(client, org):
    """MANAGER = HRMS Admin for tasks: any department, like ADMIN."""
    dept_x = make_department(client, org, "Design")
    dept_y = make_department(client, org, "Engineering")
    manager_x = make_staff(client, org, "MANAGER", code="M-X", department_id=dept_x)
    emp_x = make_staff(client, org, "EMPLOYEE", code="E-X", department_id=dept_x)
    emp_y = make_staff(client, org, "EMPLOYEE", code="E-Y", department_id=dept_y)

    tid_x = create_task(client, manager_x["headers"], emp_x["id"])
    assert tid_x.status_code == 201, tid_x.text
    tid_x = tid_x.json()["id"]
    assert create_task(client, manager_x["headers"], emp_y["id"]).status_code == 201

    tid_y = create_task(client, org_headers(org), emp_y["id"]).json()["id"]
    seen = client.get(f"{BASE}/", headers=manager_x["headers"]).json()
    ids = {i["id"] for i in seen["items"]}
    assert tid_x in ids and tid_y in ids
    assert client.post(f"{BASE}/{tid_y}/hold", headers=manager_x["headers"]).status_code == 200


def test_status_filter(client, org):
    w1 = make_staff(client, org, "EMPLOYEE", code="W-1")
    w2 = make_staff(client, org, "EMPLOYEE", code="W-2")
    t1 = create_task(client, org_headers(org), w1["id"]).json()["id"]
    create_task(client, org_headers(org), w2["id"])
    client.post(f"{BASE}/{t1}/start", headers=w1["headers"])
    client.post(f"{BASE}/{t1}/submit", json={"employee_remarks": "done"}, headers=w1["headers"])
    client.post(f"{BASE}/{t1}/review/approve", json={"quality_of_task": "GOOD"}, headers=org_headers(org))

    completed = client.get(f"{BASE}/?status=COMPLETED", headers=org_headers(org)).json()
    assert completed["total"] == 1
    not_started = client.get(f"{BASE}/?status=NOT_STARTED", headers=org_headers(org)).json()
    assert not_started["total"] == 1


# ---- delete ----------------------------------------------------------------------------

def test_delete_task_without_logged_time(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]
    assert client.delete(f"{BASE}/{tid}", headers=org_headers(org)).status_code == 204
    assert client.get(f"{BASE}/{tid}", headers=org_headers(org)).status_code == 404


def test_delete_refused_once_time_is_logged(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]
    assert client.post(f"{BASE}/{tid}/start", headers=worker["headers"]).status_code == 200
    r = client.delete(f"{BASE}/{tid}", headers=org_headers(org))
    assert r.status_code == 409
    assert client.get(f"{BASE}/{tid}", headers=org_headers(org)).status_code == 200


def test_employee_cannot_delete(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = create_task(client, org_headers(org), worker["id"]).json()["id"]
    assert client.delete(f"{BASE}/{tid}", headers=worker["headers"]).status_code == 403


def test_delete_is_tenant_isolated(client):
    org_a = make_org(client, "a")
    org_b = make_org(client, "b")
    worker_a = make_staff(client, org_a, "EMPLOYEE", code="A-1")
    tid = create_task(client, org_headers(org_a), worker_a["id"]).json()["id"]
    assert client.delete(f"{BASE}/{tid}", headers=org_headers(org_b)).status_code == 404
