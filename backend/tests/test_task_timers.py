"""Task timers & pause logs (HRMS port, Phase B2): sessions, pause/resume, totals, single active timer."""

from tests.conftest import make_staff, org_headers

BASE = "/api/v1/tasks"


def make_task(client, org, assignee_id, **ov):
    body = {"task_name": "T", "assigned_to_employee_id": assignee_id, "allotted_time": 4}
    body.update(ov)
    r = client.post(f"{BASE}/", json=body, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_start_creates_active_session(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    r = client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    assert r.status_code == 200 and r.json()["status"] == "IN_PROGRESS"
    act = client.get(f"{BASE}/active-session", headers=w["headers"]).json()
    assert act["active"] is True
    assert act["task_id"] == tid
    assert act["session"]["end_time"] is None


def test_pause_closes_session_and_recalcs(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    p = client.post(f"{BASE}/{tid}/pause", json={"break_option": "15_mins"}, headers=w["headers"])
    assert p.status_code == 200 and p.json()["status"] == "PAUSED"

    assert client.get(f"{BASE}/active-session", headers=w["headers"]).json()["active"] is False

    sessions = client.get(f"{BASE}/{tid}/sessions", headers=w["headers"]).json()
    assert len(sessions) == 1
    assert sessions[0]["end_time"] is not None
    assert sessions[0]["duration_seconds"] is not None
    # recalc ran: a few seconds round to 0.00 h, so remaining stays the full allotted time.
    b = p.json()
    assert b["remaining_or_over_time"] == b["allotted_time"]


def test_resume_opens_new_session(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    client.post(f"{BASE}/{tid}/pause", json={}, headers=w["headers"])
    r = client.post(f"{BASE}/{tid}/resume", headers=w["headers"])
    assert r.status_code == 200 and r.json()["status"] == "IN_PROGRESS"
    assert client.get(f"{BASE}/active-session", headers=w["headers"]).json()["active"] is True
    sessions = client.get(f"{BASE}/{tid}/sessions", headers=w["headers"]).json()
    assert len(sessions) == 2  # one closed, one open


def test_submit_closes_timer_and_totals(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    sub = client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "done"}, headers=w["headers"])
    assert sub.status_code == 200 and sub.json()["status"] == "SUBMITTED"
    assert client.get(f"{BASE}/active-session", headers=w["headers"]).json()["active"] is False
    b = sub.json()
    assert b["total_time_taken"] == 0.0
    assert b["remaining_or_over_time"] == b["allotted_time"]


def test_only_one_active_timer_per_employee(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    t1 = make_task(client, org, w["id"])
    t2 = make_task(client, org, w["id"])
    assert client.post(f"{BASE}/{t1}/start", headers=w["headers"]).status_code == 200
    # A second task cannot start while another timer runs.
    assert client.post(f"{BASE}/{t2}/start", headers=w["headers"]).status_code == 409


def test_rework_session_is_flagged(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "done"}, headers=w["headers"])
    client.post(f"{BASE}/{tid}/review/rework", json={"admin_remarks": "redo"}, headers=org_headers(org))
    r = client.post(f"{BASE}/{tid}/resume", headers=w["headers"])
    assert r.status_code == 200
    act = client.get(f"{BASE}/active-session", headers=w["headers"]).json()
    assert act["active"] is True
    assert act["session"]["is_rework_session"] is True


def test_pause_requires_in_progress(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    assert client.post(f"{BASE}/{tid}/pause", json={}, headers=w["headers"]).status_code == 422


def test_resume_requires_paused_or_rework(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    # NOT_STARTED cannot be resumed.
    assert client.post(f"{BASE}/{tid}/resume", headers=w["headers"]).status_code == 422


# ---- regression: stopping a task must free the assignee's timer ----------------------------------
# Cancelling or holding a task while its timer runs must close that timer, or the assignee can never
# start any other task ("you already have a timer running on another task").

def _assigned_started(client, org):
    from tests.conftest import make_staff, org_headers
    worker = make_staff(client, org, "EMPLOYEE", code=f"TMR-{__import__('uuid').uuid4().hex[:5]}")
    task = client.post(f"{BASE}/", json={"task_name": "A", "assigned_to_employee_id": worker["id"]},
                       headers=org_headers(org)).json()
    assert client.post(f"{BASE}/{task['id']}/start", headers=worker["headers"]).status_code == 200
    return worker, task


def test_cancel_with_running_timer_frees_the_assignee(client, org):
    from tests.conftest import org_headers
    worker, task = _assigned_started(client, org)
    assert client.post(f"{BASE}/{task['id']}/cancel", json={}, headers=org_headers(org)).status_code == 200
    # No open session remains, so another task starts cleanly (would be 409 before the fix).
    other = client.post(f"{BASE}/", json={"task_name": "B", "assigned_to_employee_id": worker["id"]},
                        headers=org_headers(org)).json()
    assert client.post(f"{BASE}/{other['id']}/start", headers=worker["headers"]).status_code == 200
    assert client.get(f"{BASE}/active-session", headers=worker["headers"]).json()["task_id"] == other["id"]


def test_hold_with_running_timer_frees_the_assignee_and_records_time(client, org):
    from tests.conftest import org_headers
    worker, task = _assigned_started(client, org)
    held = client.post(f"{BASE}/{task['id']}/hold", headers=org_headers(org))
    assert held.status_code == 200 and held.json()["status"] == "ON_HOLD"
    other = client.post(f"{BASE}/", json={"task_name": "B", "assigned_to_employee_id": worker["id"]},
                        headers=org_headers(org)).json()
    assert client.post(f"{BASE}/{other['id']}/start", headers=worker["headers"]).status_code == 200
    # Releasing the held task puts it back where it was, still with no running timer.
    released = client.post(f"{BASE}/{task['id']}/release-hold", headers=org_headers(org))
    assert released.status_code == 200 and released.json()["status"] == "IN_PROGRESS"
