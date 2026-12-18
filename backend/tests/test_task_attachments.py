"""Task attachments (HRMS port, Phase B3): base64 upload, list, download, delete, validation, RBAC."""

import base64

from tests.conftest import make_org, make_staff, org_headers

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


# ---- regression: a team lead cannot delete an attachment on another department's task -------------

def test_team_lead_cannot_delete_other_department_attachment(client, org):
    dept_a = client.post("/api/v1/departments/", json={"name": "A"}, headers=org_headers(org)).json()["id"]
    dept_b = client.post("/api/v1/departments/", json={"name": "B"}, headers=org_headers(org)).json()["id"]
    from tests.conftest import STRONG_PASSWORD, bearer, mint_token
    lead_b = client.post("/api/v1/employees/", json={"email": f"tlb@{org['slug']}.example.com", "employee_code": "TL-B",
                         "first_name": "Lee", "role": "TEAM_LEAD", "department_id": dept_b, "team_lead_order": 1,
                         "password": STRONG_PASSWORD}, headers=org_headers(org)).json()
    lead_b_h = bearer(mint_token(lead_b["user_id"]))
    emp_a = make_staff(client, org, "EMPLOYEE", code="E-A", department_id=dept_a)
    tid = make_task(client, org, emp_a["id"])
    att = client.post(f"{BASE}/{tid}/attachments", json={"filename": "a.txt", "content_base64": b64(b"hi")},
                      headers=org_headers(org)).json()
    # Lead of department B has no manage rights on department A's task, so cannot delete its attachment.
    assert client.delete(f"{BASE}/{tid}/attachments/{att['id']}", headers=lead_b_h).status_code == 404
    # The admin can.
    assert client.delete(f"{BASE}/{tid}/attachments/{att['id']}", headers=org_headers(org)).status_code == 204
