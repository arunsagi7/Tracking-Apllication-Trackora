"""Tests for Platform SUPER_ADMIN Organization Management module."""

import uuid

from fastapi.testclient import TestClient

from app.core.security import hash_password
from app.models.enums import UserRole
from app.models.user import User
from tests.conftest import STRONG_PASSWORD, bearer, login, make_org, make_staff, org_headers

URL = "/api/v1/platform/organizations"


def make_super_admin(client: TestClient, db_session) -> dict:
    platform = make_org(client, "platform")
    email = f"superadmin@{platform['slug']}.example.com"
    db_session.add(
        User(
            organization_id=uuid.UUID(platform["id"]),
            email=email,
            password_hash=hash_password(STRONG_PASSWORD),
            role=UserRole.SUPER_ADMIN,
        )
    )
    db_session.flush()
    return {"org": platform, "headers": bearer(login(client, email, platform["slug"]))}


def test_platform_organizations_rbac(client: TestClient, db_session) -> None:
    # 1. Unauthenticated gets 401
    assert client.get(URL).status_code == 401

    # 2. Org ADMIN gets 403
    org_admin = make_org(client)
    assert client.get(URL, headers=org_headers(org_admin)).status_code == 403

    # 3. Org MANAGER gets 403
    manager = make_staff(client, org_admin, role="MANAGER")
    assert client.get(URL, headers=bearer(manager["token"])).status_code == 403

    # 4. SUPER_ADMIN gets 200
    root = make_super_admin(client, db_session)
    res = client.get(URL, headers=root["headers"])
    assert res.status_code == 200
    data = res.json()
    assert "items" in data
    assert "summary" in data
    assert "total_organizations" in data["summary"]
    assert "active_organizations" in data["summary"]


def test_platform_create_organization(client: TestClient, db_session) -> None:
    root = make_super_admin(client, db_session)
    slug = f"acme-{uuid.uuid4().hex[:6]}"

    payload = {
        "name": "Acme Innovations",
        "slug": slug,
        "email": f"contact@{slug}.com",
        "phone": "+1 (555) 019-2834",
        "country": "United States",
        "timezone": "America/New_York",
        "admin_full_name": "Alice Vance",
        "admin_email": f"alice@{slug}.com",
        "admin_phone": "+1 (555) 019-2835",
        "status": "PENDING",
    }

    # 1. Tenant ADMIN cannot create via platform endpoint
    admin_org = make_org(client)
    res_forbidden = client.post(URL, json=payload, headers=org_headers(admin_org))
    assert res_forbidden.status_code == 403

    # 2. SUPER_ADMIN creates successfully
    res = client.post(URL, json=payload, headers=root["headers"])
    assert res.status_code == 201, res.text
    created = res.json()
    assert "organization" in created
    assert "temporary_password" in created
    assert len(created["temporary_password"]) >= 16

    org_data = created["organization"]
    assert org_data["name"] == "Acme Innovations"
    assert org_data["slug"] == slug
    assert org_data["country"] == "United States"
    assert org_data["timezone"] == "America/New_York"
    assert org_data["status"] == "PENDING"
    assert org_data["is_active"] is False
    assert org_data["admin"]["name"] == "Alice Vance"
    assert org_data["admin"]["email"] == f"alice@{slug}.com"

    # 3. Duplicate slug is rejected with 409
    res_dup = client.post(URL, json=payload, headers=root["headers"])
    assert res_dup.status_code == 409


def test_platform_list_search_and_filter(client: TestClient, db_session) -> None:
    root = make_super_admin(client, db_session)
    unique_key = uuid.uuid4().hex[:6]

    client.post(
        URL,
        json={
            "name": f"Searchable Alpha {unique_key}",
            "slug": f"alpha-{unique_key}",
            "email": f"alpha@{unique_key}.com",
            "admin_full_name": "Bob Alpha",
            "admin_email": f"bob@{unique_key}.com",
            "status": "ACTIVE",
        },
        headers=root["headers"],
    )

    client.post(
        URL,
        json={
            "name": f"Searchable Beta {unique_key}",
            "slug": f"beta-{unique_key}",
            "email": f"beta@{unique_key}.com",
            "admin_full_name": "Betty Beta",
            "admin_email": f"betty@{unique_key}.com",
            "status": "PENDING",
        },
        headers=root["headers"],
    )

    # Search by unique_key
    res_search = client.get(URL, params={"search": unique_key}, headers=root["headers"])
    assert res_search.status_code == 200
    search_items = res_search.json()["items"]
    assert len(search_items) == 2

    # Filter by status=ACTIVE
    res_active = client.get(
        URL, params={"search": unique_key, "status": "ACTIVE"}, headers=root["headers"]
    )
    assert res_active.status_code == 200
    assert len(res_active.json()["items"]) == 1
    assert res_active.json()["items"][0]["status"] == "ACTIVE"

    # Filter by status=PENDING
    res_pending = client.get(
        URL, params={"search": unique_key, "status": "PENDING"}, headers=root["headers"]
    )
    assert res_pending.status_code == 200
    assert len(res_pending.json()["items"]) == 1
    assert res_pending.json()["items"][0]["status"] == "PENDING"


def test_platform_get_and_update_organization(client: TestClient, db_session) -> None:
    root = make_super_admin(client, db_session)
    slug = f"details-{uuid.uuid4().hex[:6]}"

    created = client.post(
        URL,
        json={
            "name": "Original Name",
            "slug": slug,
            "email": f"contact@{slug}.com",
            "country": "Canada",
            "timezone": "America/Toronto",
            "admin_full_name": "Charlie Admin",
            "admin_email": f"charlie@{slug}.com",
            "status": "ACTIVE",
        },
        headers=root["headers"],
    ).json()["organization"]

    org_id = created["id"]

    # 1. Get details
    res_detail = client.get(f"{URL}/{org_id}", headers=root["headers"])
    assert res_detail.status_code == 200
    detail = res_detail.json()
    assert detail["name"] == "Original Name"
    assert detail["country"] == "Canada"
    assert detail["timezone"] == "America/Toronto"
    assert "departments" in detail
    assert "account_history" in detail
    assert len(detail["account_history"]) >= 1

    # 2. Update details
    res_patch = client.patch(
        f"{URL}/{org_id}",
        json={
            "name": "Updated Org Name",
            "country": "United Kingdom",
            "timezone": "Europe/London",
        },
        headers=root["headers"],
    )
    assert res_patch.status_code == 200
    updated = res_patch.json()
    assert updated["name"] == "Updated Org Name"
    assert updated["country"] == "United Kingdom"
    assert updated["timezone"] == "Europe/London"


def test_platform_suspension_lifecycle(client: TestClient, db_session) -> None:
    root = make_super_admin(client, db_session)
    slug = f"lifecycle-{uuid.uuid4().hex[:6]}"

    create_res = client.post(
        URL,
        json={
            "name": "Lifecycle Org",
            "slug": slug,
            "email": f"info@{slug}.com",
            "admin_full_name": "David Admin",
            "admin_email": f"david@{slug}.com",
            "status": "ACTIVE",
        },
        headers=root["headers"],
    ).json()

    org_id = create_res["organization"]["id"]
    temp_pw = create_res["temporary_password"]

    # Admin can log in while active
    token = login(client, f"david@{slug}.com", slug, temp_pw)
    assert token is not None

    # Test an authenticated call with the admin token
    me_res = client.get("/api/v1/auth/me", headers=bearer(token))
    assert me_res.status_code == 200

    # 1. Suspend the organization
    suspend_res = client.patch(
        f"{URL}/{org_id}/status",
        json={"status": "SUSPENDED", "reason": "Non-payment of SaaS invoice"},
        headers=root["headers"],
    )
    assert suspend_res.status_code == 200
    assert suspend_res.json()["status"] == "SUSPENDED"
    assert suspend_res.json()["is_active"] is False

    # 2. Existing tokens for that organization are rejected (401 or 403)
    blocked_me = client.get("/api/v1/auth/me", headers=bearer(token))
    assert blocked_me.status_code in (401, 403)

    # 3. New login attempts are rejected (401)
    login_attempt = client.post(
        "/api/v1/auth/login",
        json={"email": f"david@{slug}.com", "password": temp_pw, "organization_slug": slug},
    )
    assert login_attempt.status_code == 401

    # 4. Reactivate the organization
    activate_res = client.patch(
        f"{URL}/{org_id}/status",
        json={"status": "ACTIVE"},
        headers=root["headers"],
    )
    assert activate_res.status_code == 200
    assert activate_res.json()["status"] == "ACTIVE"
    assert activate_res.json()["is_active"] is True

    # 5. Log in is restored
    new_token = login(client, f"david@{slug}.com", slug, temp_pw)
    assert new_token is not None
    active_me = client.get("/api/v1/auth/me", headers=bearer(new_token))
    assert active_me.status_code == 200


def test_pending_organization_admin_can_log_in_after_activation(client: TestClient, db_session) -> None:
    """Create as PENDING (the form's default), activate, then the initial admin must be able to sign in."""
    root = make_super_admin(client, db_session)
    slug = f"pending-{uuid.uuid4().hex[:6]}"
    created = client.post(
        URL,
        json={
            "name": "Pending Org",
            "slug": slug,
            "email": f"info@{slug}.com",
            "admin_full_name": "Priya Admin",
            "admin_email": f"priya@{slug}.com",
        },
        headers=root["headers"],
    ).json()
    assert created["organization"]["status"] == "PENDING"
    org_id, temp_pw = created["organization"]["id"], created["temporary_password"]

    # While pending, login is refused.
    refused = client.post(
        "/api/v1/auth/login",
        json={"email": f"priya@{slug}.com", "password": temp_pw, "organization_slug": slug},
    )
    assert refused.status_code == 401

    activated = client.patch(f"{URL}/{org_id}/status", json={"status": "ACTIVE"}, headers=root["headers"])
    assert activated.status_code == 200

    token = login(client, f"priya@{slug}.com", slug, temp_pw)
    assert token is not None
    me = client.get("/api/v1/auth/me", headers=bearer(token))
    assert me.status_code == 200 and me.json()["role"] == "ADMIN"


def test_platform_overview_counts_and_rbac(client: TestClient, db_session) -> None:
    overview_url = "/api/v1/platform/overview"
    assert client.get(overview_url).status_code == 401
    org_admin = make_org(client)
    assert client.get(overview_url, headers=org_headers(org_admin)).status_code == 403

    root = make_super_admin(client, db_session)
    slug = f"ov-{uuid.uuid4().hex[:6]}"
    client.post(URL, json={"name": "Overview Org", "slug": slug, "email": f"info@{slug}.com",
                           "admin_full_name": "Olga Admin", "admin_email": f"olga@{slug}.com", "status": "ACTIVE"},
                headers=root["headers"])

    res = client.get(overview_url, headers=root["headers"])
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["summary"]["total_organizations"] >= 2
    assert data["total_employees"] >= 1
    assert len(data["signups"]) == 14 and sum(d["count"] for d in data["signups"]) >= 1
    ids = {o["id"] for o in data["organizations"]} | {o["id"] for o in data["recent"]}
    assert root["org"]["id"] not in ids  # the platform's own organization is not shown as a customer
    new_org = next(o for o in data["recent"] if o["slug"] == slug)
    assert new_org["employee_count"] == 1 and new_org["working_now"] == 0
    # aggregates only: no names or emails of employees anywhere in the answer
    assert "olga@" not in res.text and "Olga" not in res.text
