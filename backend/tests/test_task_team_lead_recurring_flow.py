"""End-to-end Team Lead access and normal/recurring task lifecycle checks."""

from datetime import date

import pytest

from tests.conftest import bearer, employee_payload, make_staff, mint_token, org_headers


TASKS = "/api/v1/tasks"
DEPTS = "/api/v1/departments"
EMPLOYEES = "/api/v1/employees"
PASSWORD = "Tr!ckora-Test-Pass-42"


def _department(client, org, name):
    r = client.post(f"{DEPTS}/", json={"name": name}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()


def _team_lead(client, org, code, department_id):
    """A team lead needs a department and a TL order, which make_staff does not set."""
    r = client.post(f"{EMPLOYEES}/", json=employee_payload(
        code, email=f"{code.lower()}@{org['slug']}.example.com", role="TEAM_LEAD", department_id=department_id,
        team_lead_order=1, password=PASSWORD), headers=org_headers(org))
    assert r.status_code == 201, r.text
    return {**r.json(), "headers": bearer(mint_token(str(r.json()["user_id"])))}


@pytest.mark.parametrize("recurring", [False, True], ids=["normal", "recurring"])
def test_team_lead_task_lifecycle(client, org, recurring):
    department = client.post(
        "/api/v1/departments/", json={"name": "Design"}, headers=org_headers(org)
    ).json()
    team_lead_response = client.post(
        "/api/v1/employees/",
        json=employee_payload(
            "TL-DESIGN", email=f"tl-design@{org['slug']}.example.com", role="TEAM_LEAD",
            department_id=department["id"], team_lead_order=1, password="Tr!ckora-Test-Pass-42",
        ),
        headers=org_headers(org),
    )
    assert team_lead_response.status_code == 201, team_lead_response.text
    team_lead = team_lead_response.json()
    team_lead_token = mint_token(str(team_lead["user_id"]))
    team_lead["headers"] = bearer(team_lead_token)
    report = client.post(
        "/api/v1/employees/",
        json=employee_payload(
            "REPORT-1", email="report@example.com", role="EMPLOYEE", department_id=department["id"],
            reports_to_user_id=team_lead["user_id"], password="Tr!ckora-Test-Pass-42",
        ),
        headers=org_headers(org),
    )
    assert report.status_code == 201, report.text
    report = report.json()

    unrelated = make_staff(client, org, "EMPLOYEE", code="OTHER-1", department_id=department["id"])
    headers = team_lead["headers"]
    task_body = {
        "task_name": "Weekly design review",
        "project_name": "Design Ops",
        "task_details": "Review the new designs",
        "assigned_to_employee_id": report["id"],
        "priority": "HIGH",
        "allotted_time": 2,
    }

    if recurring:
        today = date.today()
        created = client.post(
            f"{TASKS}/recurring",
            json={**task_body, "start_date": today.isoformat(), "end_date": today.isoformat(), "weekdays": [today.weekday()]},
            headers=headers,
        )
        assert created.status_code == 201, created.text
        schedule_id = created.json()["id"]
        assert created.json()["is_active"] is True
        assert client.get(f"{TASKS}/team", params={"mode": "normal"}, headers=headers).json()["total"] == 0
        recurring_list = client.get(f"{TASKS}/team", params={"mode": "recurring"}, headers=headers)
        assert recurring_list.status_code == 200, recurring_list.text
        assert recurring_list.json()["total"] == 1
        task = recurring_list.json()["items"][0]
        assert task["recurring_source_id"] == schedule_id
    else:
        created = client.post(f"{TASKS}/", json=task_body, headers=headers)
        assert created.status_code == 201, created.text
        task = created.json()
        assert client.get(f"{TASKS}/team", params={"mode": "normal"}, headers=headers).json()["total"] == 1
        assert client.get(f"{TASKS}/team", params={"mode": "recurring"}, headers=headers).json()["total"] == 0

    task_id = task["id"]
    assert task["status"] == "NOT_STARTED"
    assert client.post(f"{TASKS}/{task_id}/start", headers=report_headers(report)).status_code == 200
    paused = client.post(f"{TASKS}/{task_id}/pause", json={"reason": "Short break"}, headers=report_headers(report))
    assert paused.status_code == 200 and paused.json()["status"] == "PAUSED"
    resumed = client.post(f"{TASKS}/{task_id}/resume", headers=report_headers(report))
    assert resumed.status_code == 200 and resumed.json()["status"] == "IN_PROGRESS"
    submitted = client.post(f"{TASKS}/{task_id}/submit", json={"employee_remarks": "First pass complete"}, headers=report_headers(report))
    assert submitted.status_code == 200 and submitted.json()["status"] == "SUBMITTED"

    rework = client.post(f"{TASKS}/{task_id}/review/rework", json={"admin_remarks": "Please refine the layout"}, headers=headers)
    assert rework.status_code == 200 and rework.json()["status"] == "REWORK_NEEDED"
    resumed = client.post(f"{TASKS}/{task_id}/resume", headers=report_headers(report))
    assert resumed.status_code == 200 and resumed.json()["status"] == "IN_PROGRESS"
    resubmitted = client.post(f"{TASKS}/{task_id}/submit", json={"employee_remarks": "Updated as requested"}, headers=report_headers(report))
    assert resubmitted.status_code == 200 and resubmitted.json()["status"] == "RESUBMITTED"
    approved = client.post(f"{TASKS}/{task_id}/review/approve", json={"quality_of_task": "GOOD", "rating": 4}, headers=headers)
    assert approved.status_code == 200 and approved.json()["status"] == "COMPLETED"
    assert approved.json()["rating"] == 4

    assert client.get(f"{TASKS}/{task_id}", headers=unrelated["headers"]).status_code == 404
    assert client.get(f"{TASKS}/team", headers=org_headers(org)).status_code == 403

    if recurring:
        stopped = client.post(f"{TASKS}/recurring/{schedule_id}/stop", headers=headers)
        assert stopped.status_code == 204
        rules = client.get(f"{TASKS}/recurring", headers=headers)
        assert rules.status_code == 200 and rules.json()[0]["is_active"] is False


def report_headers(employee):
    return bearer(mint_token(str(employee["user_id"])))


def test_team_lead_self_task_inline_edit_and_resubmission(client, org):
    dept_r = client.post(f"{DEPTS}/", json={"name": "Tech"}, headers=org_headers(org))
    assert dept_r.status_code == 201
    department = dept_r.json()
    team_lead = _team_lead(client, org, "TL-1", department["id"])
    tl_headers = team_lead["headers"]

    # Team Lead can assign a task to themselves
    created = client.post(
        f"{TASKS}/",
        json={"task_name": "Self QA audit", "assigned_to_employee_id": team_lead["id"], "allotted_time": 2},
        headers=tl_headers,
    )
    assert created.status_code == 201, created.text
    task_id = created.json()["id"]

    # Inline edit status & due_date works on self-created task
    patched = client.patch(
        f"{TASKS}/{task_id}",
        json={"priority": "HIGH", "due_date": "2026-12-20"},
        headers=tl_headers,
    )
    assert patched.status_code == 200 and patched.json()["priority"] == "HIGH"

    # TL works & submits, can resubmit while already submitted, cannot approve own task
    assert client.post(f"{TASKS}/{task_id}/start", headers=tl_headers).status_code == 200
    sub1 = client.post(f"{TASKS}/{task_id}/submit", json={"employee_remarks": "v1"}, headers=tl_headers)
    assert sub1.status_code == 200 and sub1.json()["status"] == "SUBMITTED"
    sub2 = client.post(f"{TASKS}/{task_id}/submit", json={"employee_remarks": "v2"}, headers=tl_headers)
    assert sub2.status_code == 200 and sub2.json()["status"] == "RESUBMITTED"
    assert client.post(f"{TASKS}/{task_id}/review/approve", json={"quality_of_task": "GOOD"}, headers=tl_headers).status_code == 403


def test_team_lead_cannot_skip_the_other_departments_approval(client, org):
    own, other = _department(client, org, "Own"), _department(client, org, "Other")
    lead = _team_lead(client, org, "TL-OWN", own["id"])
    colleague = make_staff(client, org, "EMPLOYEE", code="OWN-1", department_id=own["id"])
    outsider = make_staff(client, org, "EMPLOYEE", code="OUT-1", department_id=other["id"])

    # Reassigning an ordinary task straight to another department is refused.
    task = client.post(f"{TASKS}/", json={"task_name": "A", "assigned_to_employee_id": colleague["id"]},
                       headers=lead["headers"]).json()
    moved = client.patch(f"{TASKS}/{task['id']}", json={"assigned_to_employee_id": outsider["id"]},
                         headers=lead["headers"])
    assert moved.status_code == 403, moved.text

    # A cross-department task waits for approval, and its creator cannot fill in the assignee meanwhile.
    pending = client.post(f"{TASKS}/", json={"task_name": "B", "assigned_to_employee_id": outsider["id"]},
                          headers=lead["headers"]).json()
    assert pending["department_request_status"] == "pending" and pending["assigned_to_employee_id"] is None
    forced = client.patch(f"{TASKS}/{pending['id']}", json={"assigned_to_employee_id": outsider["id"]},
                          headers=lead["headers"])
    assert forced.status_code == 403, forced.text


def test_assignee_cannot_complete_own_task_and_status_change_stops_timer(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-SELF")
    task = client.post(f"{TASKS}/", json={"task_name": "A", "assigned_to_employee_id": worker["id"]},
                       headers=org_headers(org)).json()
    url = f"{TASKS}/{task['id']}"
    assert client.post(f"{url}/start", headers=worker["headers"]).status_code == 200
    for outcome in ("COMPLETED", "REWORK_NEEDED"):
        assert client.patch(url, json={"status": outcome}, headers=worker["headers"]).status_code == 403

    assert client.patch(url, json={"status": "NOT_STARTED"}, headers=worker["headers"]).status_code == 200
    second = client.post(f"{TASKS}/", json={"task_name": "B", "assigned_to_employee_id": worker["id"]},
                         headers=org_headers(org)).json()
    # Would be 409 "timer already running" if the first task's timer had been left open.
    assert client.post(f"{TASKS}/{second['id']}/start", headers=worker["headers"]).status_code == 200


def test_team_lead_directory_hides_phone_numbers_of_other_people(client, org):
    department = _department(client, org, "Design")
    lead = _team_lead(client, org, "TL-DIR", department["id"])
    for code, reports_to in (("MINE", lead["user_id"]), ("OTHERS", None)):
        r = client.post(f"{EMPLOYEES}/", json=employee_payload(
            code, email=f"{code.lower()}@{org['slug']}.example.com", phone="+919876543210",
            reports_to_user_id=reports_to), headers=org_headers(org))
        assert r.status_code == 201, r.text
    listed = client.get(f"{EMPLOYEES}/", headers=lead["headers"])
    assert listed.status_code == 200, listed.text
    phones = {e["employee_code"]: e["phone"] for e in listed.json()["items"]}
    assert phones["MINE"] == "+919876543210" and phones["OTHERS"] is None
