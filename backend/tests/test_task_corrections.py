"""Time corrections (HRMS port, Phase B7): request a session fix, admin/manager decides, time recalcs."""

from datetime import datetime, timedelta

from tests.conftest import make_org, make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

BASE = "/api/v1/tasks"


def make_department(client, org, name):
    return client.post("/api/v1/departments/", json={"name": name}, headers=org_headers(org)).json()["id"]


def closed_session(client, org, w, allotted=4):
    tid = client.post(f"{BASE}/", json={"task_name": "T", "assigned_to_employee_id": w["id"], "allotted_time": allotted},
                      headers=org_headers(org)).json()["id"]
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    client.post(f"{BASE}/{tid}/pause", json={}, headers=w["headers"])
    sess = client.get(f"{BASE}/{tid}/sessions", headers=w["headers"]).json()[0]
    return tid, sess


def req_end(sess, minutes=30):
    start = datetime.fromisoformat(sess["start_time"])
    return (start + timedelta(minutes=minutes)).isoformat()


def request_correction(client, w, sess, minutes=30):
    return client.post(f"{BASE}/corrections",
                       json={"session_id": sess["id"], "reason": "forgot to stop", "requested_end_time": req_end(sess, minutes)},
                       headers=w["headers"])


def test_request_and_approve_updates_time(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid, sess = closed_session(client, org, w)
    r = request_correction(client, w, sess, 30)
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    assert r.json()["status"] == "PENDING"

    pend = client.get(f"{BASE}/corrections?status=PENDING", headers=org_headers(org)).json()
    assert any(c["id"] == cid for c in pend)

    d = client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "APPROVE", "admin_notes": "ok"}, headers=org_headers(org))
    assert d.status_code == 200 and d.json()["status"] == "APPROVED"

    task = client.get(f"{BASE}/{tid}", headers=org_headers(org)).json()
    assert task["total_time_taken"] == 0.5  # 30 min applied


def test_reject_leaves_time_unchanged(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid, sess = closed_session(client, org, w)
    cid = request_correction(client, w, sess).json()["id"]
    d = client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "REJECT", "admin_notes": "no"}, headers=org_headers(org))
    assert d.status_code == 200 and d.json()["status"] == "REJECTED"
    task = client.get(f"{BASE}/{tid}", headers=org_headers(org)).json()
    assert task["total_time_taken"] == 0.0


def test_cannot_request_twice(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid, sess = closed_session(client, org, w)
    assert request_correction(client, w, sess).status_code == 201
    assert request_correction(client, w, sess).status_code == 409


def test_cannot_correct_open_session(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = client.post(f"{BASE}/", json={"task_name": "T", "assigned_to_employee_id": w["id"]}, headers=org_headers(org)).json()["id"]
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    sess = client.get(f"{BASE}/{tid}/sessions", headers=w["headers"]).json()[0]
    assert sess["end_time"] is None
    assert request_correction(client, w, sess).status_code == 422


def test_cannot_correct_others_session(client, org):
    w1 = make_staff(client, org, "EMPLOYEE", code="W-1")
    w2 = make_staff(client, org, "EMPLOYEE", code="W-2")
    tid, sess = closed_session(client, org, w1)
    assert request_correction(client, w2, sess).status_code == 404


def test_employee_cannot_decide(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid, sess = closed_session(client, org, w)
    cid = request_correction(client, w, sess).json()["id"]
    assert client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "APPROVE"}, headers=w["headers"]).status_code == 403


def test_manager_sees_and_decides_every_department(client, org):
    """MANAGER = HRMS Admin for tasks, so corrections are not limited to one department."""
    dept_x = make_department(client, org, "Design")
    dept_y = make_department(client, org, "Engineering")
    mgr_x = make_staff(client, org, "MANAGER", code="M-X", department_id=dept_x)
    emp_x = make_staff(client, org, "EMPLOYEE", code="E-X", department_id=dept_x)
    emp_y = make_staff(client, org, "EMPLOYEE", code="E-Y", department_id=dept_y)

    _, sess_x = closed_session(client, org, emp_x)
    _, sess_y = closed_session(client, org, emp_y)
    cid_x = request_correction(client, emp_x, sess_x).json()["id"]
    cid_y = request_correction(client, emp_y, sess_y).json()["id"]

    seen = client.get(f"{BASE}/corrections?status=PENDING", headers=mgr_x["headers"]).json()
    ids = {c["id"] for c in seen}
    assert cid_x in ids and cid_y in ids

    assert client.post(f"{BASE}/corrections/{cid_x}/decision", json={"decision": "APPROVE"}, headers=mgr_x["headers"]).status_code == 200
    assert client.post(f"{BASE}/corrections/{cid_y}/decision", json={"decision": "APPROVE"}, headers=mgr_x["headers"]).status_code == 200


def test_tenant_isolation(client):
    org_a = make_org(client, "a")
    org_b = make_org(client, "b")
    wa = make_staff(client, org_a, "EMPLOYEE", code="A-1")
    _, sess = closed_session(client, org_a, wa)
    cid = request_correction(client, wa, sess).json()["id"]
    assert client.get(f"{BASE}/corrections?status=PENDING", headers=org_headers(org_b)).json() == []
    assert client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "APPROVE"}, headers=org_headers(org_b)).status_code == 404
