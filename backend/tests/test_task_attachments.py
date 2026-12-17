"""Task attachments (HRMS port, Phase B3): base64 upload, list, download, delete, validation, RBAC."""

import base64

from tests.conftest import make_org, make_staff, org_headers
import pytest

pytestmark = pytest.mark.usefixtures("without_task_checkin")

BASE = "/api/v1/tasks"


def make_task(client, org, assignee_id):
    r = client.post(f"{BASE}/", json={"task_name": "T", "assigned_to_employee_id": assignee_id},
                    headers=org_headers(org))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def b64(content: bytes) -> str:
    return base64.b64encode(content).decode()


def test_upload_list_download(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    content = b"%PDF-1.4 fake report bytes"
    up = client.post(f"{BASE}/{tid}/attachments",
                     json={"filename": "report.pdf", "content_base64": b64(content)},
                     headers=w["headers"])
    assert up.status_code == 201, up.text
    body = up.json()
    assert body["filename"] == "report.pdf"
    assert body["content_type"] == "application/pdf"
    assert body["size_bytes"] == len(content)
    assert body["uploaded_by_name"]

    listing = client.get(f"{BASE}/{tid}/attachments", headers=w["headers"]).json()
    assert len(listing) == 1 and listing[0]["id"] == body["id"]

    dl = client.get(f"{BASE}/{tid}/attachments/{body['id']}/download", headers=w["headers"])
    assert dl.status_code == 200
    assert dl.content == content
    assert "report.pdf" in dl.headers.get("content-disposition", "")


def test_video_is_rejected(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    r = client.post(f"{BASE}/{tid}/attachments",
                    json={"filename": "clip.mp4", "content_base64": b64(b"xx")}, headers=w["headers"])
    assert r.status_code == 422


def test_invalid_base64_is_rejected(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    r = client.post(f"{BASE}/{tid}/attachments",
                    json={"filename": "x.pdf", "content_base64": "not*valid*base64"}, headers=w["headers"])
    assert r.status_code == 422


def test_non_assignee_employee_cannot_list(client, org):
    w1 = make_staff(client, org, "EMPLOYEE", code="W-1")
    w2 = make_staff(client, org, "EMPLOYEE", code="W-2")
    tid = make_task(client, org, w1["id"])
    assert client.get(f"{BASE}/{tid}/attachments", headers=w2["headers"]).status_code == 404


def test_tenant_isolation(client):
    org_a = make_org(client, "a")
    org_b = make_org(client, "b")
    wa = make_staff(client, org_a, "EMPLOYEE", code="A-1")
    tid = make_task(client, org_a, wa["id"])
    up = client.post(f"{BASE}/{tid}/attachments",
                     json={"filename": "a.txt", "content_base64": b64(b"secret")}, headers=wa["headers"]).json()
    # Org B cannot see or download org A's attachment.
    assert client.get(f"{BASE}/{tid}/attachments", headers=org_headers(org_b)).status_code == 404
    assert client.get(f"{BASE}/{tid}/attachments/{up['id']}/download", headers=org_headers(org_b)).status_code == 404


def test_uploader_can_delete(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    up = client.post(f"{BASE}/{tid}/attachments",
                     json={"filename": "x.txt", "content_base64": b64(b"hi")}, headers=w["headers"]).json()
    d = client.delete(f"{BASE}/{tid}/attachments/{up['id']}", headers=w["headers"])
    assert d.status_code == 204
    assert client.get(f"{BASE}/{tid}/attachments", headers=w["headers"]).json() == []


def test_employee_cannot_delete_others_upload(client, org):
    w = make_staff(client, org, "EMPLOYEE", code="W-1")
    tid = make_task(client, org, w["id"])
    # Admin uploads a creation attachment; the assignee employee may not delete it.
    up = client.post(f"{BASE}/{tid}/attachments",
                     json={"filename": "brief.txt", "content_base64": b64(b"brief"),
                           "is_creation_attachment": True}, headers=org_headers(org)).json()
    assert client.delete(f"{BASE}/{tid}/attachments/{up['id']}", headers=w["headers"]).status_code == 404
    # Admin can delete it.
    assert client.delete(f"{BASE}/{tid}/attachments/{up['id']}", headers=org_headers(org)).status_code == 204
