import uuid

import pytest
from fastapi.testclient import TestClient

from app.core.security import hash_password
from app.models import Organization, User
from app.models.enums import UserRole
from tests.conftest import STRONG_PASSWORD, bearer, login, make_org, org_headers, make_staff

URL = "/api/v1/organizations/"


def make_super_admin(client: TestClient, db_session) -> dict:
    """SUPER_ADMIN accounts cannot be self-registered; the test inserts one directly."""
    platform = make_org(client, "platform")
    email = f"root@{platform['slug']}.example.com"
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


def test_my_organization(client: TestClient) -> None:
    org = make_org(client)
    response = client.get(f"{URL}me", headers=org_headers(org))
    assert response.status_code == 200
    assert response.json()["id"] == org["id"]


def test_organizations_cannot_be_created_without_registering(client: TestClient) -> None:
    """The old open POST /organizations is gone: organizations come only from /auth/register."""
    assert client.post(URL, json={"name": "X", "slug": "x-corp"}).status_code in (401, 405)
    org = make_org(client)
    assert client.post(URL, json={"name": "X", "slug": "x-corp"}, headers=org_headers(org)).status_code == 405


def test_admin_can_read_only_their_own_organization(client: TestClient) -> None:
    a, b = make_org(client, "a"), make_org(client, "b")
    assert client.get(f"{URL}{a['id']}", headers=org_headers(a)).json()["slug"] == a["slug"]
    other = client.get(f"{URL}{b['id']}", headers=org_headers(a))
    assert other.status_code == 404  # not 403: existence of other tenants is not revealed
    assert client.get(f"{URL}{uuid.uuid4()}", headers=org_headers(a)).status_code == 404


def test_listing_all_organizations_is_super_admin_only(client: TestClient, db_session) -> None:
    admin_org = make_org(client)
    assert client.get(URL, headers=org_headers(admin_org)).status_code == 403
    assert client.get(URL).status_code == 401

    root = make_super_admin(client, db_session)
    listing = client.get(URL, params={"page": 1, "page_size": 5}, headers=root["headers"]).json()
    assert listing["page_size"] == 5
    ids = {item["id"] for item in listing["items"]}
    assert root["org"]["id"] in ids
    # the super admin can read any organization
    assert client.get(f"{URL}{admin_org['id']}", headers=root["headers"]).status_code == 200


def test_pagination_limits_are_validated(client: TestClient, db_session) -> None:
    root = make_super_admin(client, db_session)
    assert client.get(URL, params={"page": 0}, headers=root["headers"]).status_code == 422
    assert client.get(URL, params={"page_size": 101}, headers=root["headers"]).status_code == 422


def test_super_admin_row_really_has_the_role(client: TestClient, db_session) -> None:
    root = make_super_admin(client, db_session)
    me = client.get("/api/v1/auth/me", headers=root["headers"]).json()
    assert me["role"] == "SUPER_ADMIN"
    assert db_session.get(Organization, uuid.UUID(root["org"]["id"])) is not None


# ---- PUT /organizations/me (Step 9) ---------------------------------------------------------
ME_URL = "/api/v1/organizations/me"


def test_admin_updates_name_email_and_phone(client: TestClient) -> None:
    org = make_org(client)
    h = org_headers(org)
    r = client.put(ME_URL, json={"name": "New Name", "email": "Hello@Example.com", "phone": "+91 98765 43210"}, headers=h)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["name"], body["email"], body["phone"]) == ("New Name", "hello@example.com", "+91 98765 43210")
    assert body["slug"] == org["slug"] and body["id"] == org["id"] and body["is_active"] is True
    assert client.get(ME_URL, headers=h).json()["name"] == "New Name"  # persisted


def test_partial_update_and_clearing_optional_fields(client: TestClient) -> None:
    org = make_org(client)
    h = org_headers(org)
    client.put(ME_URL, json={"email": "a@example.com", "phone": "+91 11111 11111"}, headers=h)
    r = client.put(ME_URL, json={"name": "Only Name"}, headers=h).json()
    assert r["name"] == "Only Name" and r["email"] == "a@example.com" and r["phone"] == "+91 11111 11111"
    cleared = client.put(ME_URL, json={"email": None, "phone": None}, headers=h).json()
    assert cleared["email"] is None and cleared["phone"] is None and cleared["name"] == "Only Name"


@pytest.mark.parametrize(
    "body",
    [
        {"name": ""}, {"name": None}, {"name": "x" * 256}, {"email": "not-an-email"}, {"phone": "abc"}, {"phone": "12"},
        {"slug": "hijack"}, {"id": "00000000-0000-0000-0000-000000000000"}, {"organization_id": "00000000-0000-0000-0000-000000000000"},
        {"is_active": False}, {"role": "SUPER_ADMIN"},
    ],
)
def test_invalid_or_forbidden_fields_are_rejected(client: TestClient, body: dict) -> None:
    org = make_org(client)
    h = org_headers(org)
    assert client.put(ME_URL, json=body, headers=h).status_code == 422
    after = client.get(ME_URL, headers=h).json()
    assert after["slug"] == org["slug"] and after["is_active"] is True and after["name"] == org["name"]


def test_only_admin_can_update(client: TestClient) -> None:
    org = make_org(client)
    manager = make_staff(client, org, "MANAGER")
    employee = make_staff(client, org, "EMPLOYEE")
    for who in (manager, employee):
        assert client.put(ME_URL, json={"name": "Nope"}, headers=who["headers"]).status_code == 403
    assert client.put(ME_URL, json={"name": "Nope"}).status_code == 401
    assert client.get(ME_URL, headers=org_headers(org)).json()["name"] == org["name"]


def test_update_can_never_touch_another_organization(client: TestClient) -> None:
    a, b = make_org(client, "a"), make_org(client, "b")
    # B's id in the body is rejected outright ...
    assert client.put(ME_URL, json={"id": b["id"], "name": "Hacked"}, headers=org_headers(a)).status_code == 422
    # ... and a normal update by A changes only A.
    client.put(ME_URL, json={"name": "A renamed"}, headers=org_headers(a))
    assert client.get(ME_URL, headers=org_headers(b)).json()["name"] == b["name"]
    assert client.get(ME_URL, headers=org_headers(a)).json()["name"] == "A renamed"
    # There is no PUT /organizations/{id} at all.
    assert client.put(f"/api/v1/organizations/{b['id']}", json={"name": "x"}, headers=org_headers(a)).status_code == 405


def test_manager_can_read_but_employee_cannot(client: TestClient) -> None:
    org = make_org(client)
    manager = make_staff(client, org, "MANAGER")
    employee = make_staff(client, org, "EMPLOYEE")
    assert client.get(ME_URL, headers=manager["headers"]).status_code == 200
    assert client.get(ME_URL, headers=employee["headers"]).status_code == 403
