"""Submit validation (HRMS port, Phase B6): content required, work link must be a real URL."""

import base64

from tests.conftest import make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

BASE = "/api/v1/tasks"


def setup_in_progress(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = client.post(f"{BASE}/", json={"task_name": "T", "assigned_to_employee_id": w["id"]},
                      headers=org_headers(org)).json()["id"]
    client.post(f"{BASE}/{tid}/start", headers=w["headers"])
    return w, tid


def test_submit_requires_content(client, org):
    w, tid = setup_in_progress(client, org)
    # No link, no remarks, no attachment -> rejected.
    assert client.post(f"{BASE}/{tid}/submit", json={}, headers=w["headers"]).status_code == 422


def test_submit_with_remarks_ok(client, org):
    w, tid = setup_in_progress(client, org)
    r = client.post(f"{BASE}/{tid}/submit", json={"employee_remarks": "done"}, headers=w["headers"])
    assert r.status_code == 200 and r.json()["status"] == "SUBMITTED"


def test_submit_with_valid_link_ok(client, org):
    w, tid = setup_in_progress(client, org)
    r = client.post(f"{BASE}/{tid}/submit", json={"task_sheet_link": "https://docs.example.com/x"}, headers=w["headers"])
    assert r.status_code == 200


def test_submit_invalid_link_rejected(client, org):
    w, tid = setup_in_progress(client, org)
    r = client.post(f"{BASE}/{tid}/submit", json={"task_sheet_link": "not-a-url"}, headers=w["headers"])
    assert r.status_code == 422


def test_submit_with_attachment_only_ok(client, org):
    w, tid = setup_in_progress(client, org)
    client.post(f"{BASE}/{tid}/attachments",
                json={"filename": "a.txt", "content_base64": base64.b64encode(b"hi").decode()},
                headers=w["headers"])
    r = client.post(f"{BASE}/{tid}/submit", json={}, headers=w["headers"])
    assert r.status_code == 200
