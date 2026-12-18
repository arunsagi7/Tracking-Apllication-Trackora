"""Time corrections (HRMS port, Phase B7): request a session fix, admin/manager decides, time recalcs.

The clock is frozen per test (app.core.clock.utcnow): a session is worked in the past, then "now" is moved
forward, so a corrected end time is a real past time — never in the future, which is rejected.
"""

from datetime import UTC, datetime, timedelta

import pytest

from app.core import clock
from tests.conftest import make_org, make_staff, org_headers

BASE = "/api/v1/tasks"
T0 = datetime(2026, 11, 3, 9, 0, tzinfo=UTC)  # when the session is worked
NOW = datetime(2026, 11, 3, 18, 0, tzinfo=UTC)  # "now" when the correction is requested/decided


@pytest.fixture
def frozen(monkeypatch):
    """Clock helper: default to NOW, callable to move it."""
    def _set(moment: datetime = NOW) -> None:
        monkeypatch.setattr(clock, "utcnow", lambda: moment)
    _set(NOW)
    return _set


def make_department(client, org, name):
    return client.post("/api/v1/departments/", json={"name": name}, headers=org_headers(org)).json()["id"]


def _team_lead(client, org, code, department_id, order=1):
    from tests.conftest import STRONG_PASSWORD, bearer, login, mint_token
    payload = {"email": f"{code.lower()}@{org['slug']}.example.com", "employee_code": code, "first_name": "Lee",
               "role": "TEAM_LEAD", "department_id": department_id, "team_lead_order": order, "password": STRONG_PASSWORD}
    emp = client.post("/api/v1/employees/", json=payload, headers=org_headers(org)).json()
    token = mint_token(emp["user_id"])
    return {**emp, "token": token, "headers": bearer(token)}


def closed_session(client, org, w, frozen, allotted=4):
    """A session worked at T0 (30 min), with the clock now at NOW."""
    frozen(T0)
    tid = client.post(f"{BASE}/", json={"task_name": "T", "assigned_to_employee_id": w["id"], "allotted_time": allotted},
                      headers=org_headers(org)).json()["id"]
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    frozen(T0 + timedelta(minutes=30))
    client.post(f"{BASE}/{tid}/pause", json={}, headers=w["headers"])
    sess = client.get(f"{BASE}/{tid}/sessions", headers=w["headers"]).json()[0]
    frozen(NOW)
    return tid, sess


def req_end(minutes=30):
    return (T0 + timedelta(minutes=minutes)).isoformat()


def request_correction(client, w, sess, minutes=30):
    return client.post(f"{BASE}/corrections",
                       json={"session_id": sess["id"], "reason": "forgot to stop", "requested_end_time": req_end(minutes)},
                       headers=w["headers"])


def test_request_and_approve_updates_time(client, org, frozen):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid, sess = closed_session(client, org, w, frozen)
    r = request_correction(client, w, sess, 45)
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    assert r.json()["status"] == "PENDING"

    pend = client.get(f"{BASE}/corrections?status=PENDING", headers=org_headers(org)).json()
    assert any(c["id"] == cid for c in pend)

    d = client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "APPROVE", "admin_notes": "ok"}, headers=org_headers(org))
    assert d.status_code == 200 and d.json()["status"] == "APPROVED"

    task = client.get(f"{BASE}/{tid}", headers=org_headers(org)).json()
    assert task["total_time_taken"] == 0.75  # 45 min applied


def test_reject_leaves_time_unchanged(client, org, frozen):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid, sess = closed_session(client, org, w, frozen)
    cid = request_correction(client, w, sess).json()["id"]
    d = client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "REJECT", "admin_notes": "no"}, headers=org_headers(org))
    assert d.status_code == 200 and d.json()["status"] == "REJECTED"
    task = client.get(f"{BASE}/{tid}", headers=org_headers(org)).json()
    assert task["total_time_taken"] == 0.5  # the originally worked 30 min


def test_a_corrected_end_in_the_future_is_rejected(client, org, frozen):
    """The inflation guard: you cannot move the end far into the future to log time never worked."""
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid, sess = closed_session(client, org, w, frozen)
    future = (NOW + timedelta(days=30)).isoformat()
    r = client.post(f"{BASE}/corrections",
                    json={"session_id": sess["id"], "reason": "x", "requested_end_time": future},
                    headers=w["headers"])
    assert r.status_code == 422


def test_a_team_lead_cannot_approve_their_own_correction(client, org, frozen):
    dept = make_department(client, org, "Design")
    lead = _team_lead(client, org, "TL-1", dept)
    tid, sess = closed_session(client, org, lead, frozen)
    cid = request_correction(client, lead, sess).json()["id"]
    # The lead can normally decide corrections in their scope, but never their own.
    assert client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "APPROVE"}, headers=lead["headers"]).status_code == 403
    # An admin still can.
    assert client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "APPROVE"}, headers=org_headers(org)).status_code == 200


def test_cannot_request_twice(client, org, frozen):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid, sess = closed_session(client, org, w, frozen)
    assert request_correction(client, w, sess).status_code == 201
    assert request_correction(client, w, sess).status_code == 409


def test_cannot_correct_open_session(client, org, frozen):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    frozen(T0)
    tid = client.post(f"{BASE}/", json={"task_name": "T", "assigned_to_employee_id": w["id"]}, headers=org_headers(org)).json()["id"]
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    sess = client.get(f"{BASE}/{tid}/sessions", headers=w["headers"]).json()[0]
    frozen(NOW)
    assert sess["end_time"] is None
    assert request_correction(client, w, sess).status_code == 422


def test_cannot_correct_others_session(client, org, frozen):
    w1 = make_staff(client, org, "EMPLOYEE", code="W-1")
    w2 = make_staff(client, org, "EMPLOYEE", code="W-2")
    tid, sess = closed_session(client, org, w1, frozen)
    assert request_correction(client, w2, sess).status_code == 404


def test_employee_cannot_decide(client, org, frozen):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid, sess = closed_session(client, org, w, frozen)
    cid = request_correction(client, w, sess).json()["id"]
    assert client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "APPROVE"}, headers=w["headers"]).status_code == 403


def test_manager_scoped_to_own_department(client, org, frozen):
    dept_x = make_department(client, org, "Design")
    dept_y = make_department(client, org, "Engineering")
    mgr_x = make_staff(client, org, "MANAGER", code="M-X", department_id=dept_x)
    emp_x = make_staff(client, org, "EMPLOYEE", code="E-X", department_id=dept_x)
    emp_y = make_staff(client, org, "EMPLOYEE", code="E-Y", department_id=dept_y)

    _, sess_x = closed_session(client, org, emp_x, frozen)
    _, sess_y = closed_session(client, org, emp_y, frozen)
    cid_x = request_correction(client, emp_x, sess_x).json()["id"]
    cid_y = request_correction(client, emp_y, sess_y).json()["id"]

    seen = client.get(f"{BASE}/corrections?status=PENDING", headers=mgr_x["headers"]).json()
    ids = {c["id"] for c in seen}
    assert cid_x in ids and cid_y not in ids

    assert client.post(f"{BASE}/corrections/{cid_x}/decision", json={"decision": "APPROVE"}, headers=mgr_x["headers"]).status_code == 200
    assert client.post(f"{BASE}/corrections/{cid_y}/decision", json={"decision": "APPROVE"}, headers=mgr_x["headers"]).status_code == 404


def test_tenant_isolation(client, frozen):
    org_a = make_org(client, "a")
    org_b = make_org(client, "b")
    wa = make_staff(client, org_a, "EMPLOYEE", code="A-1")
    _, sess = closed_session(client, org_a, wa, frozen)
    cid = request_correction(client, wa, sess).json()["id"]
    assert client.get(f"{BASE}/corrections?status=PENDING", headers=org_headers(org_b)).json() == []
    assert client.post(f"{BASE}/corrections/{cid}/decision", json={"decision": "APPROVE"}, headers=org_headers(org_b)).status_code == 404
