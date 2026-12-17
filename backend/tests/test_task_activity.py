"""Task activity log (HRMS port, Phase B5): every action is audited, access-scoped."""

import base64

from tests.conftest import make_org, make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

BASE = "/api/v1/tasks"


def make_task(client, org, assignee_id):
    r = client.post(f"{BASE}/", json={"task_name": "T", "assigned_to_employee_id": assignee_id}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def actions(client, tid, headers):
    r = client.get(f"{BASE}/{tid}/activity", headers=headers)
    assert r.status_code == 200, r.text
    return [a["action"] for a in r.json()]


def test_full_trail_is_recorded(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    assert actions(client, tid, org_headers(org)) == ["CREATED"]

    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "done"}, headers=w["headers"])
    client.post(f"{BASE}/{tid}/review/approve", json={"quality_of_task": "GOOD", "rating": 4}, headers=org_headers(org))

    acts = actions(client, tid, org_headers(org))  # newest first
    assert acts[:4] == ["APPROVED", "SUBMITTED", "STARTED", "CREATED"]

    full = client.get(f"{BASE}/{tid}/activity", headers=org_headers(org)).json()
    assert all(a["actor_name"] for a in full)  # actor email resolved
    approved = next(a for a in full if a["action"] == "APPROVED")
    assert approved["to_status"] == "COMPLETED"
    assert "GOOD" in approved["note"]


def test_rework_hold_cancel_logged(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "done"}, headers=w["headers"])
    client.post(f"{BASE}/{tid}/review/rework", json={"admin_remarks": "redo"}, headers=org_headers(org))
    assert "REWORK_REQUESTED" in actions(client, tid, org_headers(org))

    t2 = make_task(client, org, w["id"])
    client.post(f"{BASE}/{t2}/hold", headers=org_headers(org))
    client.post(f"{BASE}/{t2}/release-hold", headers=org_headers(org))
    client.post(f"{BASE}/{t2}/cancel", json={"cancel_reason": "drop"}, headers=org_headers(org))
    acts = actions(client, t2, org_headers(org))
    assert {"HOLD", "RELEASED_HOLD", "CANCELLED"} <= set(acts)


def test_attachment_actions_logged(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    up = client.post(f"{BASE}/{tid}/attachments",
                     json={"filename": "a.txt", "content_base64": base64.b64encode(b"hi").decode()},
                     headers=w["headers"]).json()
    assert "ATTACHMENT_ADDED" in actions(client, tid, w["headers"])
    client.delete(f"{BASE}/{tid}/attachments/{up['id']}", headers=w["headers"])
    assert "ATTACHMENT_REMOVED" in actions(client, tid, w["headers"])


def test_non_assignee_cannot_view_activity(client, org):
    w1 = make_staff(client, org, "EMPLOYEE", code="W-1")
    w2 = make_staff(client, org, "EMPLOYEE", code="W-2")
    tid = make_task(client, org, w1["id"])
    assert client.get(f"{BASE}/{tid}/activity", headers=w2["headers"]).status_code == 404


def test_tenant_isolation(client):
    org_a = make_org(client, "a")
    org_b = make_org(client, "b")
    wa = make_staff(client, org_a, "EMPLOYEE", code="A-1")
    tid = make_task(client, org_a, wa["id"])
    assert client.get(f"{BASE}/{tid}/activity", headers=org_headers(org_b)).status_code == 404
