"""Per-task comments (HRMS port, Phase B8): threaded discussion, access-scoped."""

from tests.conftest import make_org, make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

BASE = "/api/v1/tasks"


def make_task(client, org, assignee_id):
    return client.post(f"{BASE}/", json={"task_name": "T", "assigned_to_employee_id": assignee_id},
                       headers=org_headers(org)).json()["id"]


def test_comment_thread(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    r1 = client.post(f"{BASE}/{tid}/comments", json={"text": "please start"}, headers=org_headers(org))
    assert r1.status_code == 201 and r1.json()["text"] == "please start" and r1.json()["actor_name"]
    r2 = client.post(f"{BASE}/{tid}/comments", json={"text": "on it"}, headers=w["headers"])
    assert r2.status_code == 201
    thread = client.get(f"{BASE}/{tid}/comments", headers=w["headers"]).json()
    assert [c["text"] for c in thread] == ["please start", "on it"]  # oldest first


def test_empty_comment_rejected(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    assert client.post(f"{BASE}/{tid}/comments", json={"text": ""}, headers=org_headers(org)).status_code == 422
    assert client.post(f"{BASE}/{tid}/comments", json={"text": "   "}, headers=org_headers(org)).status_code == 422


def test_non_assignee_cannot_comment(client, org):
    w1 = make_staff(client, org, "EMPLOYEE", code="W-1")
    w2 = make_staff(client, org, "EMPLOYEE", code="W-2")
    tid = make_task(client, org, w1["id"])
    assert client.get(f"{BASE}/{tid}/comments", headers=w2["headers"]).status_code == 404
    assert client.post(f"{BASE}/{tid}/comments", json={"text": "hi"}, headers=w2["headers"]).status_code == 404


def test_tenant_isolation(client):
    org_a = make_org(client, "a")
    org_b = make_org(client, "b")
    wa = make_staff(client, org_a, "EMPLOYEE", code="A-1")
    tid = make_task(client, org_a, wa["id"])
    client.post(f"{BASE}/{tid}/comments", json={"text": "secret"}, headers=wa["headers"])
    assert client.get(f"{BASE}/{tid}/comments", headers=org_headers(org_b)).status_code == 404
