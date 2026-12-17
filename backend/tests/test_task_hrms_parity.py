"""HRMS task-management rules ported into Trakora (HRMS is the reference implementation).

Covers: check-in before task work, MANAGER = ADMIN task permissions, creator-only edits/deletes, admin-only
hold and cancel, department requests routed to the first checked-in team lead, multi-assignee tasks with
per-person timers and review, ordered inter-team workflows, recurring schedule edits, project deletion and
SUPER_ADMIN keeping its higher access.
"""

import uuid
from datetime import date, timedelta

from tests.conftest import bearer, employee_payload, make_staff, mint_token, org_headers

TASKS = "/api/v1/tasks"
DEPTS = "/api/v1/departments"
EMPLOYEES = "/api/v1/employees"
ATT = "/api/v1/attendance"
PASSWORD = "Tr!ckora-Test-Pass-42"


def _department(client, org, name):
    r = client.post(f"{DEPTS}/", json={"name": name}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()


def _person(client, org, code, role="EMPLOYEE", **extra):
    r = client.post(f"{EMPLOYEES}/", json=employee_payload(
        code, email=f"{code.lower()}@{org['slug']}.example.com", role=role, password=PASSWORD, **extra,
    ), headers=org_headers(org))
    assert r.status_code == 201, r.text
    body = r.json()
    return {**body, "headers": bearer(mint_token(str(body["user_id"])))}


def _check_in(client, person):
    r = client.post(f"{ATT}/clock-in", headers=person["headers"])
    assert r.status_code == 200, r.text


def _team(client, org, prefix="D"):
    """A department with a checked-in team lead and two direct reports."""
    dept = _department(client, org, f"{prefix} Dept")
    lead = _person(client, org, f"{prefix}-TL", "TEAM_LEAD", department_id=dept["id"], team_lead_order=1)
    a = _person(client, org, f"{prefix}-A", department_id=dept["id"], reports_to_user_id=lead["user_id"])
    b = _person(client, org, f"{prefix}-B", department_id=dept["id"], reports_to_user_id=lead["user_id"])
    for p in (lead, a, b):
        _check_in(client, p)
    return dept, lead, a, b


def _admin_task(client, org, assignee_id, **extra):
    body = {"task_name": "Prepare report", "assigned_to_employee_id": assignee_id, "allotted_time": 2, **extra}
    r = client.post(f"{TASKS}/", json=body, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()


# ---- check-in ------------------------------------------------------------------------------
def test_employee_must_check_in_to_create_or_work(client, org):
    dept = _department(client, org, "Ops")
    worker = _person(client, org, "CI-1", department_id=dept["id"])
    other = _person(client, org, "CI-2", department_id=dept["id"])

    r = client.post(f"{TASKS}/", json={"task_name": "Mine"}, headers=worker["headers"])
    assert r.status_code == 403 and "Check in" in r.json()["error"]["message"]

    task = _admin_task(client, org, worker["id"])
    r = client.post(f"{TASKS}/{task['id']}/start", headers=worker["headers"])
    assert r.status_code == 403 and "Check in" in r.json()["error"]["message"]

    _check_in(client, worker)
    # A personal task always belongs to its creator, whatever assignee the client sent.
    r = client.post(f"{TASKS}/", json={"task_name": "Mine", "assigned_to_employee_id": other["id"]},
                    headers=worker["headers"])
    assert r.status_code == 201, r.text
    assert r.json()["assigned_to_employee_id"] == worker["id"]
    assert client.post(f"{TASKS}/{task['id']}/start", headers=worker["headers"]).status_code == 200


# ---- role mapping ----------------------------------------------------------------------------
def test_manager_has_admin_task_permissions_across_departments(client, org):
    dept, lead, a, _ = _team(client, org, "MG")
    manager = make_staff(client, org, "MANAGER", code="MGR-1")  # no department at all

    r = client.post(f"{TASKS}/", json={"task_name": "Audit", "assigned_to_employee_id": a["id"], "allotted_time": 1},
                    headers=manager["headers"])
    assert r.status_code == 201, r.text
    task = r.json()
    assert task["department_id"] == dept["id"]
    assert task["department_request_status"] == "not_requested"

    client.post(f"{TASKS}/{task['id']}/start", headers=a["headers"])
    assert client.post(f"{TASKS}/{task['id']}/submit", json={"employee_remarks": "done"}, headers=a["headers"]).status_code == 200
    queue = client.get(f"{TASKS}/review-queue", headers=manager["headers"]).json()
    assert task["id"] in {row["id"] for row in queue}
    r = client.post(f"{TASKS}/{task['id']}/review/approve", json={"quality_of_task": "SATISFACTORY", "rating": 4},
                    headers=manager["headers"])
    assert r.status_code == 200 and r.json()["status"] == "COMPLETED"
    assert r.json()["quality_of_task"] == "SATISFACTORY"


def test_hold_and_cancel_are_admin_only_and_stop_the_clock(client, org):
    _, lead, a, _ = _team(client, org, "HC")
    task = _admin_task(client, org, a["id"])
    client.post(f"{TASKS}/{task['id']}/start", headers=a["headers"])

    assert client.post(f"{TASKS}/{task['id']}/hold", headers=lead["headers"]).status_code == 403
    r = client.post(f"{TASKS}/{task['id']}/hold", headers=org_headers(org))
    assert r.status_code == 200 and r.json()["status"] == "ON_HOLD"
    assert client.get(f"{TASKS}/active-session", headers=a["headers"]).json()["active"] is False
    # The clock stopped on hold, so an in-progress task comes back paused.
    r = client.post(f"{TASKS}/{task['id']}/release-hold", headers=org_headers(org))
    assert r.status_code == 200 and r.json()["status"] == "PAUSED"
    assert client.post(f"{TASKS}/{task['id']}/cancel", json={}, headers=lead["headers"]).status_code == 403


def test_only_creator_edits_details_and_assignee_changes_status(client, org):
    _, lead, a, _ = _team(client, org, "ED")
    manager = make_staff(client, org, "MANAGER", code="MGR-ED")
    task = _admin_task(client, org, a["id"])

    assert client.patch(f"{TASKS}/{task['id']}", json={"task_name": "x"}, headers=manager["headers"]).status_code == 403
    assert client.patch(f"{TASKS}/{task['id']}", json={"task_name": "x"}, headers=a["headers"]).status_code == 403
    assert client.patch(f"{TASKS}/{task['id']}", json={"status": "IN_PROGRESS"}, headers=a["headers"]).status_code == 200
    r = client.patch(f"{TASKS}/{task['id']}", json={"task_name": "Renamed"}, headers=org_headers(org))
    assert r.status_code == 200 and r.json()["task_name"] == "Renamed"

    done = _admin_task(client, org, a["id"])
    client.post(f"{TASKS}/{done['id']}/start", headers=a["headers"])
    client.post(f"{TASKS}/{done['id']}/submit", json={"employee_remarks": "ok"}, headers=a["headers"])
    client.post(f"{TASKS}/{done['id']}/review/approve", json={"quality_of_task": "GOOD"}, headers=org_headers(org))
    r = client.patch(f"{TASKS}/{done['id']}", json={"task_name": "late"}, headers=org_headers(org))
    assert r.status_code == 409


def test_delete_is_creator_only(client, org):
    _, lead, a, _ = _team(client, org, "DL")
    task = _admin_task(client, org, a["id"])
    manager = make_staff(client, org, "MANAGER", code="MGR-DL")
    assert client.delete(f"{TASKS}/{task['id']}", headers=manager["headers"]).status_code == 403
    assert client.delete(f"{TASKS}/{task['id']}", headers=a["headers"]).status_code == 403
    assert client.delete(f"{TASKS}/{task['id']}", headers=org_headers(org)).status_code == 204


# ---- team lead review -------------------------------------------------------------------------
def test_team_lead_does_not_review_other_departments_work(client, org):
    _, lead, a, _ = _team(client, org, "RV")
    elsewhere = _department(client, org, "RV Elsewhere")
    outsider = _person(client, org, "RV-X", department_id=elsewhere["id"])
    _check_in(client, outsider)
    mine = _admin_task(client, org, a["id"])
    theirs = _admin_task(client, org, outsider["id"])
    for task, worker in ((mine, a), (theirs, outsider)):
        client.post(f"{TASKS}/{task['id']}/start", headers=worker["headers"])
        client.post(f"{TASKS}/{task['id']}/submit", json={"employee_remarks": "ok"}, headers=worker["headers"])

    queue = {row["id"] for row in client.get(f"{TASKS}/review-queue", headers=lead["headers"]).json()}
    assert mine["id"] in queue and theirs["id"] not in queue
    assert client.post(f"{TASKS}/{theirs['id']}/review/approve", json={"quality_of_task": "GOOD"},
                       headers=lead["headers"]).status_code == 403
    r = client.post(f"{TASKS}/{mine['id']}/review/rework", json={"admin_remarks": "Fix totals"}, headers=lead["headers"])
    assert r.status_code == 200 and r.json()["status"] == "REWORK_NEEDED"


# ---- department requests ----------------------------------------------------------------------
def test_department_request_goes_to_first_checked_in_lead(client, org):
    home, requester, _, _ = _team(client, org, "HOME")
    target = _department(client, org, "Target")
    lead_one = _person(client, org, "TG-TL1", "TEAM_LEAD", department_id=target["id"], team_lead_order=1)
    lead_two = _person(client, org, "TG-TL2", "TEAM_LEAD", department_id=target["id"], team_lead_order=2)
    worker = _person(client, org, "TG-W", department_id=target["id"], reports_to_user_id=lead_one["user_id"])
    _check_in(client, lead_two)  # lead one is not checked in
    _check_in(client, worker)

    r = client.post(f"{TASKS}/", json={
        "task_name": "Need design", "assigned_to_employee_id": worker["id"], "department_id": target["id"],
        "workspace_scope": "department", "allotted_time": 1,
    }, headers=requester["headers"])
    assert r.status_code == 201, r.text
    task = r.json()
    assert task["department_request_status"] == "pending"
    assert task["assigned_to_employee_id"] == worker["id"]
    assert task["department_request_recipient_employee_id"] == lead_two["id"]

    # The assignee cannot work on it, and it is not in their workload yet.
    assert client.post(f"{TASKS}/{task['id']}/start", headers=worker["headers"]).status_code == 403
    mine = client.get(f"{TASKS}/workspace", params={"scope": "mine", "bucket": "active"}, headers=worker["headers"]).json()
    assert task["id"] not in {row["id"] for row in mine}

    pending = client.get(f"{TASKS}/workspace", params={
        "scope": "department_requests", "department_id": target["id"]}, headers=lead_two["headers"]).json()
    assert [row["id"] for row in pending] == [task["id"]]
    # Lead one checks in: the pending request moves to them (lower team lead order wins).
    _check_in(client, lead_one)
    pending = client.get(f"{TASKS}/workspace", params={
        "scope": "department_requests", "department_id": target["id"]}, headers=lead_two["headers"]).json()
    assert pending == []
    assert client.post(f"{TASKS}/{task['id']}/department-decision", json={"decision": "APPROVE"},
                       headers=lead_two["headers"]).status_code == 403
    r = client.post(f"{TASKS}/{task['id']}/department-decision", json={"decision": "APPROVE"},
                    headers=lead_one["headers"])
    assert r.status_code == 200 and r.json()["department_request_status"] == "approved"

    external = client.get(f"{TASKS}/workspace", params={"scope": "mine", "bucket": "external"},
                          headers=worker["headers"]).json()
    assert [row["id"] for row in external] == [task["id"]]
    outcomes = client.get(f"{TASKS}/workspace", params={
        "scope": "department_mine", "department_id": target["id"], "outcome_status": "approved"},
        headers=requester["headers"]).json()
    assert [row["id"] for row in outcomes] == [task["id"]]
    assert client.post(f"{TASKS}/{task['id']}/start", headers=worker["headers"]).status_code == 200


# ---- multi-assignee ------------------------------------------------------------------------------
def test_multi_assignee_task_tracks_each_person(client, org):
    dept, lead, a, b = _team(client, org, "MA")
    r = client.post(f"{TASKS}/", json={
        "task_name": "Shared", "workspace_scope": "team",
        "assignees": [{"employee_id": a["id"], "allotted_time": 2}, {"employee_id": b["id"], "allotted_time": 3}],
    }, headers=lead["headers"])
    assert r.status_code == 201, r.text
    task = r.json()
    assert task["allotted_time"] == 5.0 and len(task["assignees"]) == 2
    assert task["assigned_to_employee_id"] is None

    # Each person sees their own share in their workload, with their own hours.
    rows = client.get(f"{TASKS}/workspace", params={"scope": "mine", "bucket": "active"}, headers=a["headers"]).json()
    share = next(row for row in rows if row["id"] == task["id"])
    assert share["allotted_time"] == 2.0 and share["assignment_id"]

    assert client.post(f"{TASKS}/{task['id']}/start", headers=a["headers"]).status_code == 200
    assert client.post(f"{TASKS}/{task['id']}/start", headers=b["headers"]).status_code == 200
    r = client.post(f"{TASKS}/{task['id']}/submit", json={"employee_remarks": "a done"}, headers=a["headers"])
    assert r.status_code == 200 and r.json()["status"] == "SUBMITTED"
    assert client.get(f"{TASKS}/{task['id']}", headers=lead["headers"]).json()["status"] == "IN_PROGRESS"
    # Not in review until everyone is ready.
    assert client.get(f"{TASKS}/review-queue", headers=lead["headers"]).json() == []

    client.post(f"{TASKS}/{task['id']}/submit", json={"employee_remarks": "b done"}, headers=b["headers"])
    queue = client.get(f"{TASKS}/review-queue", headers=lead["headers"]).json()
    assert len(queue) == 2
    by_person = {row["assigned_to_employee_id"]: row["assignment_id"] for row in queue}
    r = client.post(f"{TASKS}/{task['id']}/review/approve",
                    json={"assignment_id": by_person[a["id"]], "quality_of_task": "EXCELLENT", "rating": 5},
                    headers=lead["headers"])
    assert r.status_code == 200 and r.json()["status"] == "COMPLETED"
    r = client.post(f"{TASKS}/{task['id']}/review/rework",
                    json={"assignment_id": by_person[b["id"]], "admin_remarks": "redo"}, headers=lead["headers"])
    assert r.status_code == 200
    whole = client.get(f"{TASKS}/{task['id']}", headers=lead["headers"]).json()
    assert whole["status"] == "REWORK_NEEDED"
    statuses = {s["employee_id"]: s["status"] for s in whole["assignees"]}
    assert statuses == {a["id"]: "COMPLETED", b["id"]: "REWORK_NEEDED"}


def test_department_board_lists_shared_tasks_and_keeps_inter_team_steps_apart(client, org):
    dept, lead, a, b = _team(client, org, "DB")
    shared = client.post(f"{TASKS}/", json={
        "task_name": "Shared", "department_id": dept["id"], "workspace_scope": "department",
        "assignees": [{"employee_id": a["id"], "allotted_time": 1}, {"employee_id": b["id"], "allotted_time": 2}],
    }, headers=org_headers(org))
    assert shared.status_code == 201, shared.text
    flow = client.post(f"{TASKS}/inter-team", json={
        "project_name": "Flow", "department_id": dept["id"], "workspace_scope": "department",
        "series": [{"task_name": "Step", "assigned_to_employee_id": a["id"], "allotted_hours": 1}],
    }, headers=org_headers(org))
    assert flow.status_code == 201, flow.text
    step_id = flow.json()["steps"][0]["id"]

    base = {"department_id": dept["id"], "all_projects": True, "mode": "normal", "page": 1, "page_size": 100}
    board = client.get(f"{TASKS}/project-tasks", params=base, headers=org_headers(org)).json()["items"]
    ids = {t["id"] for t in board}
    assert shared.json()["id"] in ids and step_id not in ids
    row = next(t for t in board if t["id"] == shared.json()["id"])
    # HRMS lists a shared task under all of its people.
    full = lambda person: " ".join(filter(None, [person.get("first_name"), person.get("last_name")]))
    assert set(row["assignee_name"].split(", ")) == {full(a), full(b)}
    backlog = client.get(f"{TASKS}/project-tasks", params={**base, "unassigned_only": True},
                         headers=org_headers(org)).json()["items"]
    assert shared.json()["id"] not in {t["id"] for t in backlog}
    summary = client.get(f"{TASKS}/project-summary", params={"department_id": dept["id"], "project_name": "",
                                                              "all_projects": True, "mode": "normal"},
                         headers=org_headers(org)).json()
    assert summary["total"] == 1


def test_employee_cannot_create_multi_assignee_task(client, org):
    _, _, a, b = _team(client, org, "MX")
    r = client.post(f"{TASKS}/", json={
        "task_name": "Shared", "assignees": [{"employee_id": a["id"], "allotted_time": 1},
                                             {"employee_id": b["id"], "allotted_time": 1}],
    }, headers=a["headers"])
    assert r.status_code == 403


# ---- inter-team -------------------------------------------------------------------------------------
def test_inter_team_workflow_runs_in_order_with_creator_review(client, org):
    dept, lead, a, b = _team(client, org, "IT")
    r = client.post(f"{TASKS}/inter-team", json={
        "project_name": "Launch", "department_id": dept["id"], "workspace_scope": "team",
        "series": [
            {"task_name": "Draft", "assigned_to_employee_id": a["id"], "allotted_hours": 1},
            {"task_name": "Polish", "assigned_to_employee_id": b["id"], "allotted_minutes": 30},
        ],
    }, headers=lead["headers"])
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["inter_team_code"].startswith("ITASK-") and body["total_steps"] == 2
    first, second = body["steps"]
    assert first["inter_team_is_active"] is True and second["inter_team_is_active"] is False

    assert client.post(f"{TASKS}/{second['id']}/start", headers=b["headers"]).status_code == 409
    client.post(f"{TASKS}/{first['id']}/start", headers=a["headers"])
    client.post(f"{TASKS}/{first['id']}/submit", json={"employee_remarks": "draft"}, headers=a["headers"])
    assert client.get(f"{TASKS}/{second['id']}", headers=b["headers"]).json()["inter_team_is_active"] is True
    mine = client.get(f"{TASKS}/workspace", params={"mode": "interteam", "scope": "mine"}, headers=b["headers"]).json()
    assert [row["id"] for row in mine] == [second["id"]]

    # The creator cannot review until every series is submitted.
    assert client.post(f"{TASKS}/{first['id']}/review/approve", json={"quality_of_task": "GOOD"},
                       headers=lead["headers"]).status_code == 409
    client.post(f"{TASKS}/{second['id']}/start", headers=b["headers"])
    client.post(f"{TASKS}/{second['id']}/submit", json={"employee_remarks": "polished"}, headers=b["headers"])
    assert client.get(f"{TASKS}/{first['id']}", headers=lead["headers"]).json()["inter_team_status"] == "submitted"

    assert client.post(f"{TASKS}/{first['id']}/review/approve", json={"quality_of_task": "GOOD"},
                       headers=lead["headers"]).status_code == 200
    r = client.post(f"{TASKS}/{second['id']}/review/rework", json={"admin_remarks": "again"}, headers=lead["headers"])
    assert r.status_code == 200
    step = client.get(f"{TASKS}/{second['id']}", headers=b["headers"]).json()
    assert step["inter_team_status"] == "rework_needed" and step["inter_team_is_active"] is True
    client.post(f"{TASKS}/{second['id']}/resume", headers=b["headers"])
    client.post(f"{TASKS}/{second['id']}/submit", json={"employee_remarks": "fixed"}, headers=b["headers"])
    client.post(f"{TASKS}/{second['id']}/review/approve", json={"quality_of_task": "EXCELLENT"}, headers=lead["headers"])
    assert client.get(f"{TASKS}/{second['id']}", headers=lead["headers"]).json()["inter_team_status"] == "completed"


def test_employee_cannot_create_inter_team_workflow(client, org):
    dept, _, a, _ = _team(client, org, "IE")
    r = client.post(f"{TASKS}/inter-team", json={
        "project_name": "X", "department_id": dept["id"],
        "series": [{"task_name": "S", "assigned_to_employee_id": a["id"], "allotted_hours": 1}],
    }, headers=a["headers"])
    assert r.status_code == 403


# ---- recurring --------------------------------------------------------------------------------------
def test_recurring_schedule_edit_toggle_and_delete(client, org):
    dept, lead, a, _ = _team(client, org, "RC")
    start = date.today() - timedelta(days=6)
    r = client.post(f"{TASKS}/recurring", json={
        "task_name": "Daily check", "assigned_to_employee_id": a["id"], "start_date": start.isoformat(),
        "weekdays": [0, 1, 2, 3, 4, 5, 6], "allotted_time": 1,
    }, headers=org_headers(org))
    assert r.status_code == 201, r.text
    rule = r.json()
    rows = client.get(f"{TASKS}/workspace", params={"mode": "recurring", "scope": "mine"}, headers=a["headers"]).json()
    assert len(rows) >= 6

    today = rows[-1]["generated_for_date"]
    manager = make_staff(client, org, "MANAGER", code="MGR-RC")
    assert client.post(f"{TASKS}/recurring/{rule['id']}/toggle-date", json={"day": today},
                       headers=manager["headers"]).status_code == 403
    r = client.post(f"{TASKS}/recurring/{rule['id']}/toggle-date", json={"day": today}, headers=org_headers(org))
    assert r.status_code == 200 and r.json()["action"] == "excluded"
    dates = {row["generated_for_date"] for row in client.get(
        f"{TASKS}/workspace", params={"mode": "recurring", "scope": "mine"}, headers=a["headers"]).json()}
    assert today not in dates

    r = client.patch(f"{TASKS}/recurring/{rule['id']}", json={"task_name": "Daily review"}, headers=org_headers(org))
    assert r.status_code == 200 and r.json()["task_name"] == "Daily review"
    assert client.patch(f"{TASKS}/recurring/{rule['id']}", json={"task_name": "x"},
                        headers=lead["headers"]).status_code == 403

    occurrence = client.get(f"{TASKS}/workspace", params={"mode": "recurring", "scope": "mine"},
                            headers=a["headers"]).json()[0]
    assert client.delete(f"{TASKS}/{occurrence['id']}", headers=org_headers(org)).status_code == 204
    assert client.get(f"{TASKS}/workspace", params={"mode": "recurring", "scope": "mine"},
                      headers=a["headers"]).json() == []
    assert client.get(f"{TASKS}/recurring/{rule['id']}", headers=org_headers(org)).status_code == 404


# ---- projects ------------------------------------------------------------------------------------
def test_project_delete_is_creator_only_and_blocked_by_recorded_work(client, org):
    dept, lead, a, _ = _team(client, org, "PJ")
    r = client.post(f"{TASKS}/projects", json={"project_name": "Website", "department_id": dept["id"]},
                    headers=org_headers(org))
    assert r.status_code == 201, r.text
    project = r.json()
    task = _admin_task(client, org, a["id"], project_name="Website")
    assert client.delete(f"{TASKS}/projects/{project['id']}", headers=lead["headers"]).status_code == 403

    client.post(f"{TASKS}/{task['id']}/start", headers=a["headers"])
    assert client.delete(f"{TASKS}/projects/{project['id']}", headers=org_headers(org)).status_code == 409

    empty = client.post(f"{TASKS}/projects", json={"project_name": "Empty", "department_id": dept["id"]},
                        headers=org_headers(org)).json()
    untouched = _admin_task(client, org, a["id"], project_name="Empty")
    assert client.delete(f"{TASKS}/projects/{empty['id']}", headers=org_headers(org)).status_code == 204
    assert client.get(f"{TASKS}/{untouched['id']}", headers=org_headers(org)).status_code == 404


# ---- super admin -----------------------------------------------------------------------------------
def test_super_admin_keeps_full_task_access(client, org, db_session):
    """SUPER_ADMIN keeps its higher Trakora access: admin task powers plus creator-level rights on any task."""
    from app.core.security import hash_password
    from app.models.enums import UserRole
    from app.models.user import User
    from tests.conftest import STRONG_PASSWORD, login

    email = f"root@{org['slug']}.example.com"
    db_session.add(User(organization_id=uuid.UUID(org["id"]), email=email,
                        password_hash=hash_password(STRONG_PASSWORD), role=UserRole.SUPER_ADMIN))
    db_session.flush()
    root = bearer(login(client, email, org["slug"]))

    dept, lead, a, _ = _team(client, org, "SA")
    task = _admin_task(client, org, a["id"])  # created by the ADMIN, not the super admin
    assert client.patch(f"{TASKS}/{task['id']}", json={"task_name": "Renamed by root"}, headers=root).status_code == 200
    assert client.post(f"{TASKS}/{task['id']}/hold", headers=root).status_code == 200
    assert client.post(f"{TASKS}/{task['id']}/release-hold", headers=root).status_code == 200
    assert client.post(f"{TASKS}/{task['id']}/submit", json={"employee_remarks": "done"}, headers=a["headers"]).status_code == 200
    review = client.get(f"{TASKS}/review-queue", headers=root)
    assert review.status_code == 200 and task["id"] in {t["id"] for t in review.json()}
    assert client.post(f"{TASKS}/{task['id']}/review/approve", json={"quality_of_task": "SATISFACTORY", "rating": 3},
                       headers=root).status_code == 200
    other = _admin_task(client, org, a["id"])
    assert client.delete(f"{TASKS}/{other['id']}", headers=root).status_code == 204


# ---- department boards and reporters (HRMS department_work_q / get_all_reporters) ----------------
def _board(client, person, dept_id, **extra):
    params = {"department_id": dept_id, "all_projects": True, "mode": "normal", "page": 1, "page_size": 100, **extra}
    r = client.get(f"{TASKS}/project-tasks", params=params, headers=person["headers"])
    assert r.status_code == 200, r.text
    return {t["id"] for t in r.json()["items"]}


def test_team_lead_department_board_follows_the_assignee_not_the_reporter(client, org):
    tech, tech_lead, uma, _ = _team(client, org, "TE")
    sales, sales_lead, _, _ = _team(client, org, "SA")
    # Admin assigns Uma (Tech) and picks the Sales lead as reporter.
    task = _admin_task(client, org, uma["id"], reporter_user_id=sales_lead["user_id"])
    other = _admin_task(client, org, uma["id"])

    # Tech's own lead sees all of Tech's work; the reporter does not move it into Sales.
    assert {task["id"], other["id"]} <= _board(client, tech_lead, tech["id"])
    assert task["id"] not in _board(client, sales_lead, sales["id"])
    # In another department a lead sees only the work they report on.
    seen = _board(client, sales_lead, tech["id"])
    assert task["id"] in seen and other["id"] not in seen
    summary = client.get(f"{TASKS}/project-summary", params={"department_id": tech["id"], "project_name": "",
                                                              "all_projects": True, "mode": "normal"},
                         headers=sales_lead["headers"]).json()
    assert summary["total"] == 1

    # The reporter reviews it: it reaches their review queue and they can approve it.
    client.post(f"{TASKS}/{task['id']}/start", headers=uma["headers"])
    client.post(f"{TASKS}/{task['id']}/submit", json={"employee_remarks": "done"}, headers=uma["headers"])
    queue = client.get(f"{TASKS}/review-queue", headers=sales_lead["headers"]).json()
    assert task["id"] in {row["id"] for row in queue}
    assert task["id"] in _board(client, sales_lead, tech["id"], bucket="review")
    r = client.post(f"{TASKS}/{task['id']}/review/approve", json={"quality_of_task": "GOOD"},
                    headers=sales_lead["headers"])
    assert r.status_code == 200, r.text


def test_team_lead_reviews_work_in_their_own_department(client, org):
    dept, lead, _, _ = _team(client, org, "RV")
    second = _person(client, org, "RV-TL2", "TEAM_LEAD", department_id=dept["id"], team_lead_order=2)
    worker = _person(client, org, "RV-C", department_id=dept["id"], reports_to_user_id=second["user_id"])
    _check_in(client, worker)
    task = _admin_task(client, org, worker["id"])
    client.post(f"{TASKS}/{task['id']}/start", headers=worker["headers"])
    client.post(f"{TASKS}/{task['id']}/submit", json={"employee_remarks": "done"}, headers=worker["headers"])
    # Not this lead's direct report, but in their department.
    r = client.post(f"{TASKS}/{task['id']}/review/approve", json={"quality_of_task": "GOOD"}, headers=lead["headers"])
    assert r.status_code == 200, r.text


def test_reporter_options_list_all_admins_all_leads_and_reporting_to(client, org):
    dept, lead, _, _ = _team(client, org, "RO")
    other_dept, other_lead, _, _ = _team(client, org, "RP")
    # Uma's Reporting To is a manager from another department; she must be choosable as reporter.
    manager = _person(client, org, "RO-MGR", "MANAGER", department_id=other_dept["id"])
    junior = _person(client, org, "RO-JR", department_id=dept["id"], reports_to_user_id=manager["user_id"])

    r = client.get(f"{TASKS}/reporter-options", params={"department_id": dept["id"]}, headers=org_headers(org))
    assert r.status_code == 200, r.text
    by_user = {o["user_id"]: o for o in r.json()}
    assert lead["user_id"] in by_user and other_lead["user_id"] in by_user          # every team lead
    assert by_user[manager["user_id"]]["role"] == "MANAGER"                       # admin-level
    assert any(o["role"] == "ADMIN" for o in r.json())
    assert by_user[other_lead["user_id"]]["is_reporting_to"] is False
    # A team lead creating work sees the same list.
    lead_view = client.get(f"{TASKS}/reporter-options", params={"department_id": dept["id"]}, headers=lead["headers"])
    assert {manager["user_id"], other_lead["user_id"]} <= {o["user_id"] for o in lead_view.json()}

    task = _admin_task(client, org, junior["id"], reporter_user_id=manager["user_id"])
    assert task["reporter_user_id"] == manager["user_id"]


def test_team_lead_can_list_every_department_for_the_board_picker(client, org):
    dept, lead, _, _ = _team(client, org, "DP")
    other = _department(client, org, "DP Other")
    r = client.get(f"{TASKS}/department-options", headers=lead["headers"])
    assert r.status_code == 200, r.text
    names = {d["name"]: d for d in r.json()}
    assert {dept["name"], other["name"]} <= set(names)
    assert names[dept["name"]]["employee_count"] == 3
