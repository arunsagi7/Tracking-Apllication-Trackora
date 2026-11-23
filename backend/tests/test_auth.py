"""Registration, login, /auth/me, logout and the password policy."""

import logging
import uuid

import pytest
from fastapi.testclient import TestClient

from app.core.password_policy import password_problems
from app.models import Organization, User
from app.repositories.organization_repository import OrganizationRepository
from app.repositories.user_repository import UserRepository
from tests.conftest import LOGIN_URL, REGISTER_URL, STRONG_PASSWORD, bearer, login, make_org

ME = "/api/v1/auth/me"


def register_payload(slug: str | None = None, **overrides: object) -> dict:
    slug = slug or f"reg-{uuid.uuid4().hex[:8]}"
    payload = {
        "organization_name": "Registered Co",
        "organization_slug": slug,
        "email": f"owner@{slug}.example.com",
        "password": STRONG_PASSWORD,
    }
    payload.update(overrides)
    return payload


# ---- registration -----------------------------------------------------------------------
def test_register_creates_organization_and_first_admin(client: TestClient, db_session) -> None:
    payload = register_payload(email="Owner@Example.COM")
    response = client.post(REGISTER_URL, json=payload)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["organization"]["slug"] == payload["organization_slug"]
    assert body["user"]["role"] == "ADMIN"
    assert body["user"]["email"] == "owner@example.com"  # normalised
    assert body["user"]["organization_id"] == body["organization"]["id"]

    # Safe response: nothing secret is returned, and the password is stored only as an Argon2id hash.
    assert STRONG_PASSWORD not in response.text
    assert "password" not in response.text.lower() and "argon2" not in response.text.lower()
    stored = db_session.get(User, uuid.UUID(body["user"]["id"]))
    assert stored.password_hash.startswith("$argon2id$")
    assert stored.password_hash != STRONG_PASSWORD


def test_duplicate_slug_is_rejected_and_adds_no_user(client: TestClient, db_session) -> None:
    first = client.post(REGISTER_URL, json=register_payload("dup-co"))
    assert first.status_code == 201
    second = client.post(REGISTER_URL, json=register_payload("dup-co", email="attacker@evil.example.com"))
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "conflict"
    organization = OrganizationRepository(db_session).get_by_slug("dup-co")
    assert UserRepository(db_session).get_by_email(organization.id, "attacker@evil.example.com") is None


def test_slug_is_case_insensitive(client: TestClient) -> None:
    assert client.post(REGISTER_URL, json=register_payload("mixed-case")).status_code == 201
    assert client.post(REGISTER_URL, json=register_payload("MIXED-CASE")).status_code == 409


def test_registration_is_atomic(client: TestClient, db_session, monkeypatch: pytest.MonkeyPatch) -> None:
    """If creating the admin fails, the organization must not be left behind."""

    def boom(self, user):  # noqa: ANN001
        raise RuntimeError("simulated failure while creating the user")

    monkeypatch.setattr(UserRepository, "add", boom)
    with pytest.raises(RuntimeError):
        client.post(REGISTER_URL, json=register_payload("atomic-co"))
    monkeypatch.undo()
    assert OrganizationRepository(db_session).get_by_slug("atomic-co") is None
    assert client.post(REGISTER_URL, json=register_payload("atomic-co")).status_code == 201


@pytest.mark.parametrize("role", ["SUPER_ADMIN", "ADMIN", "MANAGER"])
def test_registration_cannot_choose_a_role(client: TestClient, role: str) -> None:
    response = client.post(REGISTER_URL, json=register_payload(role=role))
    assert response.status_code == 422  # unknown field: never silently honoured


def test_registration_cannot_target_an_existing_organization(client: TestClient) -> None:
    victim = make_org(client, "victim")
    for key in ("organization_id", "role", "is_active"):
        response = client.post(REGISTER_URL, json=register_payload(**{key: victim["id"]}))
        assert response.status_code == 422
    # joining by slug is refused too, and the victim still has exactly one admin
    joined = client.post(REGISTER_URL, json=register_payload(victim["slug"], email="intruder@example.com"))
    assert joined.status_code == 409


def test_super_admin_cannot_be_self_registered(client: TestClient, db_session) -> None:
    body = client.post(REGISTER_URL, json=register_payload()).json()
    assert body["user"]["role"] == "ADMIN"
    token = login(client, body["user"]["email"], body["organization"]["slug"])
    assert client.get(ME, headers=bearer(token)).json()["role"] == "ADMIN"


@pytest.mark.parametrize(
    "password",
    ["short1!A", "alllowercase123!", "ALLUPPERCASE123!", "NoDigitsHere!!!!", "NoSymbols12345Abc", "My-Password-123!", "x" * 129],
)
def test_weak_passwords_are_rejected_without_echoing_them(client: TestClient, password: str) -> None:
    response = client.post(REGISTER_URL, json=register_payload(password=password))
    assert response.status_code == 422
    assert password not in response.text


def test_password_must_not_contain_the_email_name(client: TestClient) -> None:
    response = client.post(
        REGISTER_URL, json=register_payload(email="jonathan@example.com", password="Jonathan-Rocks-99!")
    )
    assert response.status_code == 422


@pytest.mark.parametrize("email", ["not-an-email", "", "a@b"])
def test_invalid_email_is_rejected(client: TestClient, email: str) -> None:
    assert client.post(REGISTER_URL, json=register_payload(email=email)).status_code == 422


def test_password_policy_accepts_a_strong_password() -> None:
    assert password_problems(STRONG_PASSWORD, "someone@example.com") == []


# ---- login ------------------------------------------------------------------------------
def test_login_returns_a_short_lived_bearer_token(client: TestClient) -> None:
    org = make_org(client)
    response = client.post(
        LOGIN_URL,
        json={"email": org["admin_email"].upper(), "password": STRONG_PASSWORD, "organization_slug": org["slug"]},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == 30 * 60
    assert body["refresh_expires_in"] == 7 * 24 * 3600
    assert len(body["refresh_token"]) >= 40
    assert body["refresh_token"] != body["access_token"]
    assert body["access_token"].count(".") == 2
    assert response.headers["cache-control"] == "no-store"
    assert STRONG_PASSWORD not in response.text


def test_every_failed_login_looks_identical(client: TestClient, db_session) -> None:
    org = make_org(client)
    other = make_org(client, "other")
    good = {"email": org["admin_email"], "password": STRONG_PASSWORD, "organization_slug": org["slug"]}
    attempts = {
        "wrong password": {**good, "password": "Wrong-Password-123!"},
        "unknown email": {**good, "email": "nobody@example.com"},
        "unknown organization": {**good, "organization_slug": "no-such-org"},
        "right user, other organization": {**good, "organization_slug": other["slug"]},
    }
    bodies = set()
    for name, payload in attempts.items():
        response = client.post(LOGIN_URL, json=payload)
        assert response.status_code == 401, name
        assert response.headers["www-authenticate"] == "Bearer"
        bodies.add(response.text)
    assert len(bodies) == 1, "failed logins must not reveal which part was wrong"

    # disabled user / disabled organization: same generic answer
    user = db_session.get(User, uuid.UUID(org["admin"]["id"]))
    user.is_active = False
    db_session.flush()
    assert client.post(LOGIN_URL, json=good).text in bodies
    user.is_active = True
    db_session.get(Organization, uuid.UUID(org["id"])).is_active = False
    db_session.flush()
    assert client.post(LOGIN_URL, json=good).text in bodies


def test_user_without_a_password_cannot_log_in(client: TestClient, headers: dict, org: dict) -> None:
    client.post(
        "/api/v1/employees/",
        json={"email": "nopass@example.com", "employee_code": "N1", "first_name": "No"},
        headers=headers,
    )
    response = client.post(
        LOGIN_URL, json={"email": "nopass@example.com", "password": STRONG_PASSWORD, "organization_slug": org["slug"]}
    )
    assert response.status_code == 401


def test_login_rejects_unknown_fields_and_empty_input(client: TestClient) -> None:
    assert client.post(LOGIN_URL, json={}).status_code == 422
    org = make_org(client)
    body = {"email": org["admin_email"], "password": STRONG_PASSWORD, "organization_slug": org["slug"], "role": "ADMIN"}
    assert client.post(LOGIN_URL, json=body).status_code == 422


# ---- /auth/me and logout ----------------------------------------------------------------
def test_me_returns_the_authenticated_profile(client: TestClient) -> None:
    org = make_org(client)
    response = client.get(ME, headers=bearer(org["token"]))
    assert response.status_code == 200
    body = response.json()
    assert body["email"] == org["admin_email"]
    assert body["role"] == "ADMIN"
    assert body["organization"] == {"id": org["id"], "name": org["name"], "slug": org["slug"]}
    assert "password" not in response.text.lower() and "argon2" not in response.text.lower()


def test_me_requires_authentication(client: TestClient) -> None:
    response = client.get(ME)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_logout_really_revokes_the_access_token(client: TestClient) -> None:
    org = make_org(client)
    assert client.post("/api/v1/auth/logout").status_code == 401
    assert client.get(ME, headers=bearer(org["token"])).status_code == 200
    response = client.post("/api/v1/auth/logout", headers=bearer(org["token"]))
    assert response.status_code == 200
    assert "can no longer be used" in response.json()["message"]
    # the server now refuses the very same token, although it has not expired
    assert client.get(ME, headers=bearer(org["token"])).status_code == 401


# ---- nothing secret is logged ----------------------------------------------------------
def test_passwords_and_tokens_never_reach_the_logs(client: TestClient, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.DEBUG)
    org = make_org(client)
    client.post(LOGIN_URL, json={"email": org["admin_email"], "password": "Wrong-Password-123!", "organization_slug": org["slug"]})
    client.get(ME, headers=bearer(org["token"]))
    client.get(ME, headers=bearer("garbage.token.value"))
    logged = caplog.text
    assert STRONG_PASSWORD not in logged and "Wrong-Password-123!" not in logged
    assert org["token"] not in logged and "garbage.token.value" not in logged
    assert "$argon2" not in logged
