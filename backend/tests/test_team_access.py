from fastapi.testclient import TestClient

from tests.conftest import STRONG_PASSWORD, employee_payload, login, make_org, make_staff, org_headers


def test_admins_crud_and_tenant_isolation(client: TestClient, org: dict, headers: dict) -> None:
    listed = client.get("/api/v1/admins/", headers=headers)
    assert listed.status_code == 200
    assert len(listed.json()) == 1
    assert listed.json()[0]["email"] == org["admin_email"]
    assert "password" not in listed.text.lower()
    assert "mfa_secret" not in listed.text.lower()

    created = client.post(
        "/api/v1/admins/",
        json={
            "full_name": "Divya Admin",
            "email": "Divya@Example.com",
            "password": STRONG_PASSWORD,
            "is_active": True,
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    admin2 = created.json()
    assert admin2["full_name"] == "Divya Admin"
    assert admin2["email"] == "divya@example.com"
    assert admin2["role"] == "ADMIN"

    # New admin can sign in immediately
    token2 = login(client, "divya@example.com", org["slug"], STRONG_PASSWORD)
    assert token2

    # Edit admin
    updated = client.patch(
        f"/api/v1/admins/{admin2['id']}",
        json={"full_name": "Divya Updated", "is_active": False},
        headers=headers,
    )
    assert updated.status_code == 200
    assert updated.json()["full_name"] == "Divya Updated"
    assert updated.json()["is_active"] is False

    # Cannot deactivate self
    self_deact = client.patch(
        f"/api/v1/admins/{org['admin']['id']}",
        json={"is_active": False},
        headers=headers,
    )
    assert self_deact.status_code == 422

    # Tenant isolation: another org cannot see or modify this admin
    other = make_org(client, "other")
    assert client.patch(f"/api/v1/admins/{admin2['id']}", json={"full_name": "Hack"}, headers=org_headers(other)).status_code == 404
    assert client.delete(f"/api/v1/admins/{admin2['id']}", headers=org_headers(other)).status_code == 404

    # Non-admin role rejected
    emp = make_staff(client, org, "EMPLOYEE", code="EMP1")
    assert client.get("/api/v1/admins/", headers=emp["headers"]).status_code == 403

    # Set password works
    pw = client.post(
        f"/api/v1/admins/{admin2['id']}/set-password",
        json={"new_password": "NewStrongPass99!"},
        headers=headers,
    )
    assert pw.status_code == 200

    # Delete second admin succeeds
    assert client.delete(f"/api/v1/admins/{admin2['id']}", headers=headers).status_code == 204


def test_reporting_to_hierarchy_and_role_update(client: TestClient, org: dict, headers: dict) -> None:
    dept = client.post("/api/v1/departments/", json={"name": "Engineering"}, headers=headers).json()
    tl = make_staff(client, org, "MANAGER", code="TL-01", department_id=dept["id"])
    emp = make_staff(client, org, "EMPLOYEE", code="EMP-01", department_id=dept["id"])

    # Assign employee -> reports_to TL
    res = client.put(
        f"/api/v1/employees/{emp['id']}",
        json={"reports_to_user_id": tl["user_id"]},
        headers=headers,
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["reports_to_user_id"] == tl["user_id"]
    assert body["reports_to_role"] == "MANAGER"
    assert body["reports_to_name"] == "Asha"

    # Self-reporting rejected
    self_res = client.put(
        f"/api/v1/employees/{tl['id']}",
        json={"reports_to_user_id": tl["user_id"]},
        headers=headers,
    )
    assert self_res.status_code == 422

    # Employee cannot be a reporter
    bad_reporter = client.post(
        "/api/v1/employees/",
        json=employee_payload("EMP-02", reports_to_user_id=emp["user_id"]),
        headers=headers,
    )
    assert bad_reporter.status_code == 422

    # TL/MANAGER cannot report to another MANAGER (must report to ADMIN)
    tl2 = make_staff(client, org, "MANAGER", code="TL-02", department_id=dept["id"])
    tl_to_tl = client.put(
        f"/api/v1/employees/{tl2['id']}",
        json={"reports_to_user_id": tl["user_id"]},
        headers=headers,
    )
    assert tl_to_tl.status_code == 422

    # TL reporting to ADMIN succeeds
    tl_to_admin = client.put(
        f"/api/v1/employees/{tl2['id']}",
        json={"reports_to_user_id": org["admin"]["id"]},
        headers=headers,
    )
    assert tl_to_admin.status_code == 200
    assert tl_to_admin.json()["reports_to_role"] == "ADMIN"

    # Cross-org reporter rejected
    other = make_org(client, "other2")
    cross = client.put(
        f"/api/v1/employees/{emp['id']}",
        json={"reports_to_user_id": other["admin"]["id"]},
        headers=headers,
    )
    assert cross.status_code == 422

    # Deleting TL clears subordinate's reports_to_user_id cleanly
    assert client.delete(f"/api/v1/employees/{tl['id']}", headers=headers).status_code == 204
    refreshed = client.get(f"/api/v1/employees/{emp['id']}", headers=headers).json()
    assert refreshed["reports_to_user_id"] is None


def test_bulk_create_employees_with_departments_and_partial_errors(
    client: TestClient, org: dict, headers: dict
) -> None:
    payload = {
        "create_missing_departments": True,
        "employees": [
            {
                "employee_code": "TM-101",
                "first_name": "Priya",
                "last_name": "Nair",
                "email": "priya@example.com",
                "department_name": "Marketing",
                "role": "MANAGER",
                "designation": "Team Lead",
                "reports_to_user_id": org["admin"]["id"],
                "password": STRONG_PASSWORD,
            },
            {
                "employee_code": "TM-102",
                "first_name": "Arun",
                "email": "arun@example.com",
                "department_name": "marketing",  # case-insensitive match
                "role": "EMPLOYEE",
                "password": STRONG_PASSWORD,
            },
            {
                "employee_code": "TM-101",  # duplicate code fails only this row
                "first_name": "Dup",
                "email": "dup@example.com",
            },
        ],
    }

    res = client.post("/api/v1/employees/bulk", json=payload, headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["created_count"] == 2
    assert body["failed_count"] == 1
    assert body["results"][0]["status"] == "created"
    assert body["results"][1]["status"] == "created"
    assert body["results"][2]["status"] == "failed"

    depts = client.get("/api/v1/departments/", headers=headers).json()["items"]
    assert any(d["name"] == "Marketing" and d["employee_count"] == 2 for d in depts)
