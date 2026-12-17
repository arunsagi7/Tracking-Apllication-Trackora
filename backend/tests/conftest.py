"""Test configuration.

Safety: tests never read real credentials and never persist data. Settings are forced to
a testing environment with a throwaway SECRET_KEY, and every test that touches the
database runs inside an outer transaction that is ALWAYS rolled back (service-level
commits only release a SAVEPOINT). The development database is therefore left untouched.

The database URL comes from TEST_DATABASE_URL, falling back to DATABASE_URL from .env.
The schema must already exist: run `alembic upgrade head` first.
"""

import os
import uuid
from collections.abc import Iterator

import pytest

os.environ["ENVIRONMENT"] = "testing"
os.environ["SECRET_KEY"] = "test-only-secret-key"
os.environ["JWT_SECRET_KEY"] = "test-only-jwt-signing-secret-0123456789abcdef"
os.environ.pop("ACCESS_TOKEN_EXPIRE_MINUTES", None)
# Tenant-creating fixtures register organizations; public registration is OFF by default (hardened),
# so the test environment enables it explicitly. Production keeps the safe default.
os.environ["ALLOW_PUBLIC_REGISTRATION"] = "true"
# Rate limiting is OFF for the general suite so fixtures that create several orgs are not throttled;
# the dedicated rate-limit tests enable it explicitly.
os.environ["RATE_LIMIT_ENABLED"] = "false"
# A throwaway 256-bit MFA encryption key (Base64 of 32 bytes) so MFA tests can encrypt TOTP secrets.
import base64 as _b64
os.environ["MFA_ENCRYPTION_KEY"] = _b64.b64encode(b"0123456789abcdef0123456789abcdef").decode()
# Email verification is OFF for the general suite (register/login behave as before); the dedicated C2 tests
# enable it. Emails go to an in-memory outbox so nothing is sent and tests can read the token.
os.environ["REQUIRE_EMAIL_VERIFICATION"] = "false"
os.environ["EMAIL_BACKEND"] = "memory"
if "TEST_DATABASE_URL" in os.environ:
    os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import inspect  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.core.security import create_access_token  # noqa: E402
from app.database.session import engine, get_db  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def _schema_ready() -> None:
    if not inspect(engine).has_table("employees"):
        pytest.exit(
            "Database tables are missing. Run `alembic upgrade head` before running the tests.",
            returncode=2,
        )


@pytest.fixture
def db_session(_schema_ready: None) -> Iterator[Session]:
    """A session whose work is rolled back after every test."""
    connection = engine.connect()
    outer = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint", expire_on_commit=False)
    try:
        yield session
    finally:
        session.close()
        outer.rollback()
        connection.close()


@pytest.fixture
def client(db_session: Session) -> Iterator[TestClient]:
    app.dependency_overrides[get_db] = lambda: db_session
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


# ---- helpers ---------------------------------------------------------------------
STRONG_PASSWORD = "Tr!ckora-Test-Pass-42"
REGISTER_URL = "/api/v1/auth/register"
LOGIN_URL = "/api/v1/auth/login"


def login(client: TestClient, email: str, slug: str, password: str = STRONG_PASSWORD) -> str:
    response = client.post(LOGIN_URL, json={"email": email, "password": password, "organization_slug": slug})
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def mint_token(user_id: str) -> str:
    """Access token for a user without paying for an Argon2 verification.

    Real passwords are still hashed (register / employee create) and the real login endpoint
    is exercised in test_auth.py; helpers just skip the redundant verify to keep the suite fast.
    """
    return create_access_token(uuid.UUID(user_id)).token


def make_org(client: TestClient, slug: str | None = None) -> dict:
    """Registers a NEW organization through the public API and returns its ADMIN's token.

    Returns the organization with extra keys: ``token`` (ADMIN access token), ``admin`` (the
    ADMIN user), ``admin_email`` and ``password``. A random suffix keeps slugs unique, so tests
    never collide with real rows in the development database.
    """
    slug = f"{slug or 'org'}-{uuid.uuid4().hex[:8]}"
    email = f"admin@{slug}.example.com"
    response = client.post(
        REGISTER_URL,
        json={"organization_name": f"Org {slug}", "organization_slug": slug, "email": email, "password": STRONG_PASSWORD},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    return {
        **body["organization"],
        "admin": body["user"],
        "admin_email": email,
        "password": STRONG_PASSWORD,
        "token": mint_token(body["user"]["id"]),
    }


def org_headers(org: dict) -> dict[str, str]:
    """Authorization header of the organization's ADMIN."""
    return bearer(org["token"])


def make_staff(
    client: TestClient,
    org: dict,
    role: str = "EMPLOYEE",
    code: str | None = None,
    department_id: str | None = None,
) -> dict:
    """ADMIN creates an employee who can log in. Returns the employee plus ``token`` and ``headers``."""
    code = code or f"{role[:3]}-{uuid.uuid4().hex[:6]}"
    payload = employee_payload(
        code,
        email=f"{code.lower()}@{org['slug']}.example.com",
        role=role,
        password=STRONG_PASSWORD,
        department_id=department_id,
    )
    response = client.post("/api/v1/employees/", json=payload, headers=org_headers(org))
    assert response.status_code == 201, response.text
    employee = response.json()
    token = mint_token(employee["user_id"])
    return {**employee, "token": token, "headers": bearer(token)}


@pytest.fixture
def org(client: TestClient) -> dict:
    return make_org(client, "acme")


@pytest.fixture
def headers(org: dict) -> dict[str, str]:
    return org_headers(org)


def employee_payload(code: str = "E001", email: str | None = None, **extra: object) -> dict:
    return {
        "email": email or f"{code.lower()}@example.com",
        "employee_code": code,
        "first_name": "Asha",
        **extra,
    }


@pytest.fixture
def without_task_checkin(monkeypatch):
    """Task tests written before the HRMS check-in rule skip it; test_task_hrms_parity.py covers the rule."""
    from app.services.task_service import TaskService

    monkeypatch.setattr(TaskService, "_require_checked_in", lambda self, action: None)
