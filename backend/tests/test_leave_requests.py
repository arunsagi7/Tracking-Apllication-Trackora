"""Leave / permission requests: submission, review, decisions, RBAC and tenant isolation.

These cover the new org-scoped leave module. Fixtures come from conftest (make_org, make_staff, org_headers).
"""

from tests.conftest import make_org, make_staff, org_headers

BASE = "/api/v1/leave-requests"


def make_department(client, org, name):
    r = client.post("/api/v1/departments/", json={"name": name}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def submit(client, who, **overrides):
    body = {
        "request_type": "LEAVE", "subject": "Vacation", "reason": "Family trip",
        "start_date": "2026-12-10", "end_date": "2026-12-12",
    }
    body.update(overrides)
    return client.post(f"{BASE}/", json=body, headers=who["headers"])


# ---- employee submission ---------------------------------------------------------------

def test_employee_submits_and_sees_own_request(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    r = submit(client, worker)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "PENDING"
    assert body["request_type"] == "LEAVE"
    assert body["employee_code"] == "W-1"
    assert body["employee_name"]

    mine = client.get(f"{BASE}/mine", headers=worker["headers"])
    assert mine.status_code == 200
    assert mine.json()["total"] == 1


def test_permission_request_without_dates_is_allowed(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    r = submit(client, worker, request_type="PERMISSION", subject="Doctor",
               start_date=None, end_date=None, start_time="14:00", end_time="15:00")
    assert r.status_code == 201, r.text


def test_leave_requires_dates(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    r = submit(client, worker, start_date=None, end_date=None)
    assert r.status_code == 422


def test_end_date_before_start_is_rejected(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    r = submit(client, worker, start_date="2026-12-12", end_date="2026-12-10")
    assert r.status_code == 422


def test_account_without_employee_profile_cannot_submit(client, org):
    # The organization ADMIN from make_org has no employee profile.
    r = client.post(f"{BASE}/", json={"request_type": "LEAVE", "subject": "x",
                    "start_date": "2026-12-10", "end_date": "2026-12-11"}, headers=org_headers(org))
    assert r.status_code == 422


# ---- review + decisions ----------------------------------------------------------------

def test_admin_reviews_and_approves(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    rid = submit(client, worker).json()["id"]

    listing = client.get(f"{BASE}/", headers=org_headers(org))
    assert listing.status_code == 200
    assert any(i["id"] == rid for i in listing.json()["items"])

    decision = client.post(f"{BASE}/{rid}/decision",
                           json={"status": "APPROVED", "decision_note": "Enjoy"}, headers=org_headers(org))
    assert decision.status_code == 200, decision.text
    body = decision.json()
    assert body["status"] == "APPROVED"
    assert body["decided_by_user_id"] is not None
    assert body["decided_at"] is not None


def test_cannot_decide_twice(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    rid = submit(client, worker).json()["id"]
    assert client.post(f"{BASE}/{rid}/decision", json={"status": "APPROVED"}, headers=org_headers(org)).status_code == 200
    again = client.post(f"{BASE}/{rid}/decision", json={"status": "REJECTED"}, headers=org_headers(org))
    assert again.status_code == 409


def test_employee_cannot_access_review_list(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    assert client.get(f"{BASE}/", headers=worker["headers"]).status_code == 403


def test_status_filter(client, org):
    w1 = make_staff(client, org, "EMPLOYEE", code="W-1")
    w2 = make_staff(client, org, "EMPLOYEE", code="W-2")
    rid1 = submit(client, w1).json()["id"]
    submit(client, w2)
    client.post(f"{BASE}/{rid1}/decision", json={"status": "APPROVED"}, headers=org_headers(org))
    pending = client.get(f"{BASE}/?status=PENDING", headers=org_headers(org)).json()
    assert pending["total"] == 1
    approved = client.get(f"{BASE}/?status=APPROVED", headers=org_headers(org)).json()
    assert approved["total"] == 1


# ---- tenant isolation ------------------------------------------------------------------

def test_tenant_isolation(client):
    org_a = make_org(client, "a")
    org_b = make_org(client, "b")
    worker_a = make_staff(client, org_a, "EMPLOYEE", code="A-1")
    rid = submit(client, worker_a).json()["id"]

    # org B's admin sees nothing and cannot decide org A's request.
    assert client.get(f"{BASE}/", headers=org_headers(org_b)).json()["total"] == 0
    assert client.post(f"{BASE}/{rid}/decision", json={"status": "APPROVED"},
                       headers=org_headers(org_b)).status_code == 404


# ---- manager scoped to own department --------------------------------------------------

def test_manager_only_sees_and_decides_own_department(client, org):
    dept_x = make_department(client, org, "Design")
    dept_y = make_department(client, org, "Engineering")
    manager_x = make_staff(client, org, "MANAGER", code="M-X", department_id=dept_x)
    emp_x = make_staff(client, org, "EMPLOYEE", code="E-X", department_id=dept_x)
    emp_y = make_staff(client, org, "EMPLOYEE", code="E-Y", department_id=dept_y)

    rid_x = submit(client, emp_x).json()["id"]
    rid_y = submit(client, emp_y).json()["id"]

    seen = client.get(f"{BASE}/", headers=manager_x["headers"]).json()
    ids = {i["id"] for i in seen["items"]}
    assert rid_x in ids and rid_y not in ids

    # Manager may decide their own department's request...
    assert client.post(f"{BASE}/{rid_x}/decision", json={"status": "APPROVED"},
                       headers=manager_x["headers"]).status_code == 200
    # ...but not another department's (hidden as 404).
    assert client.post(f"{BASE}/{rid_y}/decision", json={"status": "APPROVED"},
                       headers=manager_x["headers"]).status_code == 404


# ---- notifications (web bell + Windows app) ---------------------------------------------

def _titles(client, who_headers):
    return [n["title"] for n in client.get("/api/v1/notifications/", headers=who_headers).json()]


def test_employee_is_notified_when_leave_is_approved_or_rejected(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    leave = submit(client, worker).json()
    permission = submit(client, worker, request_type="PERMISSION", subject="Doctor",
                        start_date="2026-12-10", end_date="2026-12-10", start_time="14:00", end_time="15:00").json()
    assert "Leave request from" in " ".join(_titles(client, org_headers(org)))

    r = client.post(f"{BASE}/{leave['id']}/decision", json={"status": "APPROVED", "decision_note": "Enjoy"},
                    headers=org_headers(org))
    assert r.status_code == 200, r.text
    client.post(f"{BASE}/{permission['id']}/decision", json={"status": "REJECTED"}, headers=org_headers(org))

    notes = client.get("/api/v1/notifications/", headers=worker["headers"]).json()
    by_title = {n["title"]: n for n in notes}
    assert "Leave approved" in by_title and "Permission rejected" in by_title
    assert "Enjoy" in by_title["Leave approved"]["message"]
    assert by_title["Leave approved"]["action_url"] == "/me/leave"
    assert "14:00–15:00" in by_title["Permission rejected"]["message"]
    assert client.get("/api/v1/notifications/unread-count", headers=worker["headers"]).json()["unread_count"] == 2


def test_only_the_right_manager_hears_about_a_request(client, org):
    dev = make_department(client, org, "Dev")
    ops = make_department(client, org, "Ops")
    worker = make_staff(client, org, "EMPLOYEE", code="W-1", department_id=dev)
    same = make_staff(client, org, "MANAGER", code="M-1", department_id=dev)
    other = make_staff(client, org, "MANAGER", code="M-2", department_id=ops)
    submit(client, worker)
    assert any(t.startswith("Leave request from") for t in _titles(client, same["headers"]))
    assert not _titles(client, other["headers"])


# ---- regression: leave decisions, self-approval, and attendance reflection -----------------------

def _dept(client, org, name):
    return client.post("/api/v1/departments/", json={"name": name}, headers=org_headers(org)).json()["id"]


def _past_weekday(days_back=1):
    from datetime import date, timedelta
    d = date.today() - timedelta(days=days_back)
    while d.weekday() > 4:
        d -= timedelta(days=1)
    return d


def test_manager_cannot_approve_their_own_leave(client, org):
    dept = _dept(client, org, "Design")
    mgr = make_staff(client, org, "MANAGER", code="MGR-1", department_id=dept)
    day = _past_weekday()
    req = client.post("/api/v1/leave-requests/", json={"request_type": "LEAVE", "subject": "trip",
                      "start_date": str(day), "end_date": str(day)}, headers=mgr["headers"]).json()
    # The manager scopes to their own department, but may not decide their own request.
    own = client.post(f"/api/v1/leave-requests/{req['id']}/decision", json={"status": "APPROVED"}, headers=mgr["headers"])
    assert own.status_code == 403
    # An admin still can.
    assert client.post(f"/api/v1/leave-requests/{req['id']}/decision", json={"status": "APPROVED"},
                       headers=org_headers(org)).status_code == 200


def test_approved_leave_shows_as_on_leave_in_attendance(client, org):
    emp = make_staff(client, org, "EMPLOYEE", code="LV-1")
    day = _past_weekday()
    req = client.post("/api/v1/leave-requests/", json={"request_type": "LEAVE", "subject": "sick",
                      "start_date": str(day), "end_date": str(day)}, headers=emp["headers"]).json()
    client.post(f"/api/v1/leave-requests/{req['id']}/decision", json={"status": "APPROVED"}, headers=org_headers(org))
    rows = client.get(f"/api/v1/attendance/?date_from={day}&date_to={day}", headers=org_headers(org)).json()["items"]
    mine = [r for r in rows if r["employee_code"] == "LV-1"]
    assert mine and mine[0]["status"] == "ON_LEAVE"  # was ABSENT before the fix
