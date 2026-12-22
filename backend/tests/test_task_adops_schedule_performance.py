"""HRMS task changes of 21 Dec 2026: AdOps Team Flow, organisation-wide IT-n numbers, the company work schedule,
the dashboard counts and the monthly/annual performance (KPI) report."""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest

from app.models.task import Task, TaskStatus
from tests.conftest import make_org, make_staff, org_headers
from tests.test_task_hrms_parity import _admin_task, _department, _person, _team

TASKS = "/api/v1/tasks"
SCHEDULE = f"{TASKS}/settings/work-schedule"
KPI = f"{TASKS}/reports/monthly-performance"

DEFAULT_SCHEDULE = {
    "daily_target_hours": 10, "shift_start": "09:00", "shift_end": "20:00", "working_days": [0, 1, 2, 3, 4, 5],
    "breaks": [{"name": "Lunch", "start": "13:00", "end": "13:30"}],
}


def _series(person, name="Step", **extra):
    return {"task_name": name, "assigned_to_employee_id": person["id"], "allotted_hours": 1, **extra}


def _flow_body(dept, projects, final, scope="team"):
    return {
        "department_id": dept["id"], "workspace_scope": scope, "final_task": final,
        "projects": [{"project_name": f"Project {i}", "series": s} for i, s in enumerate(projects, 1)],
    }


def _do(client, person, task):
    assert client.post(f"{TASKS}/{task['id']}/start", headers=person["headers"]).status_code == 200
    r = client.post(f"{TASKS}/{task['id']}/submit", json={"employee_remarks": "done"}, headers=person["headers"])
    assert r.status_code == 200, r.text


def _approve(client, headers, task, **extra):
    return client.post(f"{TASKS}/{task['id']}/review/approve", json={"quality_of_task": "GOOD", **extra}, headers=headers)


def _workspace(client, headers, **params):
    r = client.get(f"{TASKS}/workspace", params={"mode": "interteam", **params}, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


# ---- AdOps Team Flow -------------------------------------------------------------------------------
def test_adops_final_task_unlocks_only_after_every_project_is_approved(client, org):
    dept, lead, a, b = _team(client, org, "AF")
    r = client.post(f"{TASKS}/inter-team/adops", headers=lead["headers"],
                    json=_flow_body(dept, [[_series(a)], [_series(b)]], _series(b, "Wrap up")))
    assert r.status_code == 201, r.text
    flow = r.json()
    assert flow["adops_code"] == "ADOPS-1" and flow["total_subtasks"] == 3
    one, two = (p["steps"][0] for p in flow["projects"])
    final = flow["final_task"]
    # Both projects run at the same time; the final task waits.
    assert one["inter_team_is_active"] and two["inter_team_is_active"] and not final["inter_team_is_active"]
    assert final["is_adops_final"] and final["adops_code"] == "ADOPS-1" and final["project_name"] == "ADOPS-1"

    # Its assignee already sees it, but cannot start it.
    mine = _workspace(client, b["headers"], scope="mine")
    assert final["id"] in {row["id"] for row in mine}
    assert client.post(f"{TASKS}/{final['id']}/start", headers=b["headers"]).status_code == 409

    _do(client, a, one)
    assert _approve(client, lead["headers"], one).status_code == 200
    assert client.post(f"{TASKS}/{final['id']}/start", headers=b["headers"]).status_code == 409
    _do(client, b, two)
    assert _approve(client, lead["headers"], two).status_code == 200

    ready = client.get(f"{TASKS}/{final['id']}", headers=b["headers"]).json()
    assert ready["inter_team_is_active"] is True and ready["adops_status"] == "final_ready"
    notes = client.get("/api/v1/notifications/", headers=b["headers"]).json()
    items = notes["items"] if isinstance(notes, dict) else notes
    assert any(n["title"] == "Adops Final Task Ready" and "ADOPS-1" in n["message"] for n in items)

    _do(client, b, final)
    assert final["id"] in {row["id"] for row in _workspace(client, lead["headers"], scope="team", bucket="review")}
    assert _approve(client, lead["headers"], final).status_code == 200
    assert client.get(f"{TASKS}/{final['id']}", headers=lead["headers"]).json()["adops_status"] == "completed"


def test_adops_flow_is_created_whole_or_not_at_all(client, org, db_session):
    dept, lead, a, _ = _team(client, org, "AT")
    bad = _series(a, start_date="2026-12-20", due_date="2026-12-01")
    r = client.post(f"{TASKS}/inter-team/adops", headers=lead["headers"],
                    json=_flow_body(dept, [[_series(a)], [bad]], _series(a, "Final")))
    assert r.status_code == 422
    assert "Project 2: Due date cannot be before start date for series 1." in r.text
    assert db_session.query(Task).filter(Task.organization_id == uuid.UUID(org["id"])).count() == 0

    no_time = client.post(f"{TASKS}/inter-team/adops", headers=lead["headers"],
                          json=_flow_body(dept, [[_series(a)]], _series(a, "Final", allotted_hours=0)))
    assert no_time.status_code == 422 and "the final task" in no_time.text


def test_adops_flow_roles_and_project_filter(client, org):
    dept, _, a, _ = _team(client, org, "AR")
    body = _flow_body(dept, [[_series(a)], [_series(a)]], _series(a, "Final"))
    assert client.post(f"{TASKS}/inter-team/adops", json=body, headers=a["headers"]).status_code == 403
    flow = client.post(f"{TASKS}/inter-team/adops", json=body, headers=org_headers(org)).json()
    rows = _workspace(client, org_headers(org), scope="department", department_id=dept["id"], project_name="Project 2")
    assert [r["id"] for r in rows] == [flow["projects"][1]["steps"][0]["id"], flow["final_task"]["id"]]
    normal = client.get(f"{TASKS}/workspace", params={"mode": "normal"}, headers=org_headers(org)).json()
    assert normal == []


# ---- inter-team rules ------------------------------------------------------------------------------
def test_it_numbers_are_unique_across_workflows_and_per_organization(client, org):
    dept, lead, a, b = _team(client, org, "NU")
    body = {"project_name": "P", "department_id": dept["id"], "workspace_scope": "team",
            "series": [_series(a), _series(b)]}
    codes = []
    for _ in range(2):
        r = client.post(f"{TASKS}/inter-team", json=body, headers=lead["headers"])
        assert r.status_code == 201, r.text
        codes += [s["sub_task_code"] for s in r.json()["steps"]]
    flow = client.post(f"{TASKS}/inter-team/adops", headers=lead["headers"],
                       json=_flow_body(dept, [[_series(a)]], _series(b, "Final"))).json()
    codes += [flow["projects"][0]["steps"][0]["sub_task_code"], flow["final_task"]["sub_task_code"]]
    assert codes == [f"IT-{n}" for n in range(1, 7)]

    other = make_org(client, "other")
    dept2, lead2, c, _ = _team(client, other, "NX")
    first = client.post(f"{TASKS}/inter-team", headers=lead2["headers"], json={
        "project_name": "P", "department_id": dept2["id"], "workspace_scope": "team", "series": [_series(c)]}).json()
    assert first["steps"][0]["sub_task_code"] == "IT-1"


def test_inter_team_scope_is_the_leads_department(client, org):
    dept, lead, _, _ = _team(client, org, "SC")
    # Same department, but this person reports to nobody.
    colleague = _person(client, org, "SC-C", department_id=dept["id"])
    outsider = _person(client, org, "SC-O", department_id=_department(client, org, "SC Other")["id"])
    body = {"project_name": "P", "department_id": dept["id"], "workspace_scope": "team"}
    r = client.post(f"{TASKS}/inter-team", json={**body, "series": [_series(colleague)]}, headers=lead["headers"])
    assert r.status_code == 201, r.text
    assert len(_workspace(client, lead["headers"], scope="team")) == 1
    r = client.post(f"{TASKS}/inter-team", json={**body, "series": [_series(outsider)]}, headers=lead["headers"])
    assert r.status_code == 403


def test_series_reporter_can_open_and_review_it(client, org):
    dept, lead, a, _ = _team(client, org, "RP")
    other_dept = _department(client, org, "RP Other")
    reporter = _person(client, org, "RP-R", "TEAM_LEAD", department_id=other_dept["id"], team_lead_order=1)
    step = client.post(f"{TASKS}/inter-team", headers=lead["headers"], json={
        "project_name": "P", "department_id": dept["id"], "workspace_scope": "team",
        "series": [_series(a, reporter_user_id=reporter["user_id"])]}).json()["steps"][0]
    _do(client, a, step)
    assert client.get(f"{TASKS}/{step['id']}", headers=reporter["headers"]).status_code == 200
    queue = client.get(f"{TASKS}/review-queue", headers=reporter["headers"]).json()
    assert [row["id"] for row in queue] == [step["id"]]
    assert _approve(client, reporter["headers"], step, rating=5).status_code == 200


def test_creation_files_do_not_count_as_submitted_work(client, org):
    _, _, a, _ = _team(client, org, "CF")
    task = _admin_task(client, org, a["id"])
    file = {"filename": "brief.txt", "content_base64": "aGk=", "content_type": "text/plain"}
    client.post(f"{TASKS}/{task['id']}/attachments", json={**file, "is_creation_attachment": True}, headers=org_headers(org))
    client.post(f"{TASKS}/{task['id']}/start", headers=a["headers"])
    assert client.post(f"{TASKS}/{task['id']}/submit", json={}, headers=a["headers"]).status_code == 422
    client.post(f"{TASKS}/{task['id']}/attachments", json=file, headers=a["headers"])
    assert client.post(f"{TASKS}/{task['id']}/submit", json={}, headers=a["headers"]).status_code == 200


# ---- work schedule ---------------------------------------------------------------------------------
def test_work_schedule_defaults_and_effect_on_capacity(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="WS-1")
    default = client.get(SCHEDULE, headers=org_headers(org)).json()
    assert default["daily_target_hours"] == 10 and default["shift_hours"] == 11
    assert default["break_allowance_minutes"] == 65 and default["net_scheduled_minutes"] == 595

    changed = {**DEFAULT_SCHEDULE, "daily_target_hours": 7.5, "shift_end": "18:00", "working_days": [4, 0, 1, 2, 3]}
    r = client.put(SCHEDULE, json=changed, headers=org_headers(org))
    assert r.status_code == 200, r.text
    assert r.json()["working_days"] == [0, 1, 2, 3, 4]
    week = client.get(f"{TASKS}/reports/weekly-allocation?week_date=2026-12-11", headers=w["headers"]).json()
    assert week["total_week_capacity_hours"] == 37.5 and week["month_working_days"] == 23
    assert week["daily_target_hours"] == 7.5 and week["working_day_indices"] == [0, 1, 2, 3, 4]
    day = client.get(f"{TASKS}/reports/work-timeline", headers=w["headers"]).json()
    assert day["office_schedule"]["start_time"] == "09:00" and day["office_schedule"]["break_allowance_minutes"] == 30
    # Another organization keeps its own schedule.
    assert client.get(SCHEDULE, headers=org_headers(make_org(client, "elsewhere"))).json()["daily_target_hours"] == 10


@pytest.mark.parametrize(("change", "message"), [
    ({"daily_target_hours": 0}, "greater than 0"),
    ({"daily_target_hours": 12}, "cannot be longer than the shift"),
    ({"shift_start": "9am"}, "Shift start must use 24-hour HH:MM format."),
    ({"shift_end": "08:00"}, "later than shift start"),
    ({"working_days": []}, "at least one working day"),
    ({"working_days": [7]}, "numbered 0 to 6"),
    ({"breaks": [{"name": " ", "start": "10:00", "end": "10:10"}]}, "Break 1 needs a name."),
    ({"breaks": [{"name": "Tea", "start": "10:00", "end": "09:50"}]}, "end must be later than its start"),
    ({"breaks": [{"name": "Tea", "start": "08:00", "end": "09:10"}]}, "must be within the shift"),
    ({"breaks": [{"name": "Tea", "start": "10:00", "end": "10:30"}, {"name": "Call", "start": "10:20", "end": "10:40"}]},
     "Tea overlaps Call."),
])
def test_work_schedule_validation(client, org, change, message):
    r = client.put(SCHEDULE, json={**DEFAULT_SCHEDULE, **change}, headers=org_headers(org))
    assert r.status_code == 422 and message in r.text


def test_only_admins_and_managers_manage_the_schedule(client, org):
    _, lead, worker, _ = _team(client, org, "WR")
    for person, expected in ((make_staff(client, org, "MANAGER", code="WR-M"), 200), (lead, 403), (worker, 403)):
        assert client.get(SCHEDULE, headers=person["headers"]).status_code == expected
        assert client.put(SCHEDULE, json=DEFAULT_SCHEDULE, headers=person["headers"]).status_code == expected


# ---- dashboards ------------------------------------------------------------------------------------
def test_dashboard_counts_for_each_role(client, org):
    dept, lead, a, b = _team(client, org, "DC")
    _admin_task(client, org, a["id"], due_date="2020-01-01")
    submitted = _admin_task(client, org, b["id"])
    _do(client, b, submitted)
    shared = client.post(f"{TASKS}/", json={"task_name": "Shared", "assignees": [
        {"employee_id": a["id"], "allotted_time": 3}, {"employee_id": b["id"], "allotted_time": 1}]},
        headers=org_headers(org))
    assert shared.status_code == 201, shared.text
    client.post(f"{TASKS}/inter-team", headers=lead["headers"], json={
        "project_name": "P", "department_id": dept["id"], "workspace_scope": "team", "series": [_series(a)]})

    mine = client.get(f"{TASKS}/reports/mine", headers=a["headers"]).json()
    s = mine["summary"]
    assert (s["total_tasks"], s["normal_tasks"], s["recurring_tasks"], s["interteam_tasks"]) == (3, 2, 0, 1)
    assert s["overdue"] == 1 and s["review_pending"] == 0
    # The overdue task (2h) falls in January 2020; the 3h share and the 1h step count this month.
    assert s["monthly_assigned_hours"] == 4.0 and s["daily_work_hours"] == 10
    assert any(t["assignment_id"] and t["allotted_time"] == 3 for t in mine["tasks"])

    lead_summary = client.get(f"{TASKS}/reports/mine", headers=lead["headers"]).json()["summary"]
    assert lead_summary["review_pending"] == 1
    admin = client.get(f"{TASKS}/reports", headers=org_headers(org)).json()["summary"]
    assert (admin["normal_tasks"], admin["interteam_tasks"], admin["review_pending"]) == (3, 1, 1)


def test_requirement_requests_are_split_into_internal_and_external(client, org):
    _, _, a, b = _team(client, org, "RQ")
    outsider = _person(client, org, "RQ-O", department_id=_department(client, org, "RQ Other")["id"])
    task = _admin_task(client, org, a["id"])
    for recipient in (b, outsider):
        r = client.post(f"{TASKS}/{task['id']}/requests", headers=a["headers"],
                        json={"content": "Need input", "recipient_employee_id": recipient["id"]})
        assert r.status_code == 201, r.text
    s = client.get(f"{TASKS}/reports/mine", headers=a["headers"]).json()["summary"]
    assert (s["awaiting_requirement_requests"], s["awaiting_internal_requests"], s["awaiting_external_requests"]) == (2, 1, 1)


def test_weekly_allocation_includes_shared_task_hours(client, org):
    _, _, a, b = _team(client, org, "WA")
    client.post(f"{TASKS}/", headers=org_headers(org), json={"task_name": "Shared", "due_date": "2026-12-09", "assignees": [
        {"employee_id": a["id"], "allotted_time": 3}, {"employee_id": b["id"], "allotted_time": 1.5}]})
    week = client.get(f"{TASKS}/reports/weekly-allocation?week_date=2026-12-09", headers=a["headers"]).json()
    assert week["total_week_assigned_hours"] == 3
    everyone = client.get(f"{TASKS}/reports/weekly-allocation?week_date=2026-12-09", headers=org_headers(org)).json()
    assert everyone["total_week_assigned_hours"] == 4.5


# ---- KPI -------------------------------------------------------------------------------------------
def _completed(org, person, day: date, *, hours, rating, due=None, reworks=0):
    at = datetime(day.year, day.month, day.day, 12, tzinfo=UTC)
    return Task(
        organization_id=uuid.UUID(org["id"]), task_code=f"K-{uuid.uuid4().hex[:8]}", task_name="Done",
        assigned_to_employee_id=uuid.UUID(person["id"]), status=TaskStatus.COMPLETED, assigned_date=day,
        due_date=due, allotted_time=hours, total_time_taken=hours, submitted_date=at, reviewed_date=at,
        rating=rating, rework_count=reworks,
    )


def test_kpi_scores_closed_months_only(client, org, db_session):
    person = make_staff(client, org, "EMPLOYEE", code="KP-1")
    year = datetime.now(UTC).year - 1
    january = date(year, 1, 10)
    db_session.add_all([
        _completed(org, person, january, hours=300, rating=5, due=january),
        _completed(org, person, january, hours=20, rating=4, due=january - timedelta(days=1), reworks=2),
    ])
    db_session.flush()
    r = client.get(KPI, params={"year": year}, headers=person["headers"])
    assert r.status_code == 200, r.text
    report = r.json()
    assert len(report["closed_months"]) == 12 and report["is_admin"] is False and report["employees"] == []
    first = report["closed_months"][0]
    assert first["effective_hours"] == 320 and first["target_met_code"] == "fully_met"
    assert first["avg_rating"] == 4.5 and first["rework_count"] == 2 and first["on_time_pct"] == 50
    assert report["closed_months"][1]["target_met_code"] == "not_met"

    annual, target = report["annual_performance"], report["summary"]["total_target_hours"]
    assert annual["capacity_score"] == round(320 / target * 50, 2)
    assert annual["quality_score"] == 45
    assert annual["final_score"] == round(annual["capacity_score"] + 45, 2)
    assert report["summary"]["consistency_text"] == "1 out of 12 months target met (8.3% Consistency)"

    this_year = client.get(KPI, headers=person["headers"]).json()
    assert len(this_year["closed_months"]) == datetime.now(UTC).month - 1
    assert this_year["current_month"]["completed_tasks_count"] == 0


def test_kpi_is_private_unless_you_are_an_admin(client, org):
    _, lead, a, _ = _team(client, org, "KA")
    for person in (a, lead):
        own = client.get(KPI, headers=person["headers"]).json()
        assert own["target_employee"]["id"] == person["id"]
    assert client.get(KPI, params={"employee_id": a["id"]}, headers=lead["headers"]).status_code == 404
    admin = client.get(KPI, params={"employee_id": a["id"]}, headers=org_headers(org)).json()
    assert admin["target_employee"]["id"] == a["id"]
    assert {e["id"] for e in admin["employees"]} >= {a["id"], lead["id"]}
    outsider = make_staff(client, make_org(client, "kpi-other"), "EMPLOYEE", code="KA-9")
    assert client.get(KPI, params={"employee_id": outsider["id"]}, headers=org_headers(org)).status_code == 404
