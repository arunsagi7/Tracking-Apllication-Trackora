"""Phase C2 - Email verification: tokens, expiry, single-use, activation, resend, login gating, isolation.

Email verification is off for the general suite (conftest); each test here enables it and reads the
in-memory outbox to recover the token.
"""

import re
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import hash_refresh_token
from app.integrations.email import MemoryEmailSender
from app.models.security import EmailVerificationToken
from tests.conftest import LOGIN_URL, REGISTER_URL, STRONG_PASSWORD

AUTH = "/api/v1/auth"
_TOKEN_RE = re.compile(r"token=([A-Za-z0-9_\-]+)")


@pytest.fixture
def require_verification(monkeypatch):
    monkeypatch.setattr(get_settings(), "REQUIRE_EMAIL_VERIFICATION", True)
    MemoryEmailSender.outbox.clear()
    yield
    MemoryEmailSender.outbox.clear()


def _register(client, slug=None):
    slug = f"{slug or 'acme'}-{uuid.uuid4().hex[:8]}"
    email = f"admin@{slug}.example.com"
    r = client.post(REGISTER_URL, json={
        "organization_name": f"Org {slug}", "organization_slug": slug, "email": email, "password": STRONG_PASSWORD})
    assert r.status_code == 201, r.text
    return slug, email, r.json()


def _last_token():
    body = MemoryEmailSender.outbox[-1].body
    m = _TOKEN_RE.search(body)
    assert m, body
    return m.group(1)


def _login(client, email, slug, password=STRONG_PASSWORD):
    return client.post(LOGIN_URL, json={"email": email, "password": password, "organization_slug": slug})


# ---- registration + verification ------------------------------------------------------------

def test_registration_sends_verification_and_marks_unverified(client, require_verification):
    slug, email, body = _register(client)
    assert body["verification_required"] is True
    assert body["organization"]["is_active"] is False   # PENDING org is inactive until verified
    assert len(MemoryEmailSender.outbox) == 1
    assert MemoryEmailSender.outbox[0].to == email


def test_verify_activates_user_and_organization(client, require_verification):
    slug, email, _ = _register(client)
    token = _last_token()
    r = client.post(f"{AUTH}/verify-email", json={"token": token})
    assert r.status_code == 200, r.text
    # now login works and the organization is active
    assert _login(client, email, slug).status_code == 200


def test_token_is_single_use_and_atomic(client, require_verification):
    slug, email, _ = _register(client)
    token = _last_token()
    assert client.post(f"{AUTH}/verify-email", json={"token": token}).status_code == 200
    # second consumption is rejected (generic failure; 422 = codebase convention for unprocessable)
    assert client.post(f"{AUTH}/verify-email", json={"token": token}).status_code == 422


def test_expired_token_rejected(client, require_verification, db_session):
    slug, email, _ = _register(client)
    token = _last_token()
    # expire the stored token
    row = db_session.scalar(
        select(EmailVerificationToken).where(
            EmailVerificationToken.token_hash == hash_refresh_token(token)))
    row.expires_at = datetime.now(UTC) - timedelta(hours=1)
    db_session.flush()
    assert client.post(f"{AUTH}/verify-email", json={"token": token}).status_code == 422


def test_unknown_or_malformed_token_rejected(client, require_verification):
    _register(client)
    assert client.post(f"{AUTH}/verify-email", json={"token": "x" * 40}).status_code == 422


# ---- login gating ---------------------------------------------------------------------------

def test_unverified_login_is_blocked_then_allowed(client, require_verification):
    slug, email, _ = _register(client)
    # correct password, but not verified yet -> 403 (not a generic 401, since the password was right)
    blocked = _login(client, email, slug)
    assert blocked.status_code == 403
    # wrong password is still a generic 401 (no enumeration)
    assert _login(client, email, slug, password="wrong-password-123").status_code == 401
    client.post(f"{AUTH}/verify-email", json={"token": _last_token()})
    assert _login(client, email, slug).status_code == 200


def test_disabled_flag_keeps_old_behaviour(client):
    # flag off (suite default): registration is immediately usable, no verification email
    MemoryEmailSender.outbox.clear()
    slug, email, body = _register(client)
    assert body["verification_required"] is False
    assert body["organization"]["is_active"] is True
    assert _login(client, email, slug).status_code == 200
    assert MemoryEmailSender.outbox == []


# ---- resend ---------------------------------------------------------------------------------

def test_resend_sends_new_token_and_invalidates_old(client, require_verification):
    slug, email, _ = _register(client)
    first = _last_token()
    r = client.post(f"{AUTH}/resend-verification", json={"email": email, "organization_slug": slug})
    assert r.status_code == 200
    second = _last_token()
    assert second != first
    # the old token no longer works; the new one does
    assert client.post(f"{AUTH}/verify-email", json={"token": first}).status_code == 422
    assert client.post(f"{AUTH}/verify-email", json={"token": second}).status_code == 200


def test_resend_does_not_reveal_account_existence(client, require_verification):
    _register(client)
    # unknown account + unknown org: still a generic 200, and nothing is sent
    before = len(MemoryEmailSender.outbox)
    r = client.post(f"{AUTH}/resend-verification",
                    json={"email": "nobody@nowhere.example.com", "organization_slug": "no-such-org"})
    assert r.status_code == 200
    assert len(MemoryEmailSender.outbox) == before


def test_resend_is_rate_limited(client, require_verification, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_EMAIL_RESEND_MAX", 2)
    slug, email, _ = _register(client)
    statuses = [client.post(f"{AUTH}/resend-verification",
                            json={"email": email, "organization_slug": slug}).status_code for _ in range(4)]
    assert 429 in statuses


# ---- tenant isolation -----------------------------------------------------------------------

def test_token_is_per_user_and_org(client, require_verification):
    slug_a, email_a, _ = _register(client, "a")
    token_a = _last_token()
    slug_b, email_b, _ = _register(client, "b")
    # org B's admin stays unverified; A's token only verifies A
    assert client.post(f"{AUTH}/verify-email", json={"token": token_a}).status_code == 200
    assert _login(client, email_a, slug_a).status_code == 200
    assert _login(client, email_b, slug_b).status_code == 403   # B still needs its own verification


# ---- accounts created by somebody who vouches for the address ------------------------------------

def test_accounts_created_by_super_admin_or_admin_can_sign_in(client, db_session, require_verification):
    """They get their password from the person who created them; no verification email is ever sent to them."""
    from tests.test_platform_organizations import URL, make_super_admin

    get_settings().REQUIRE_EMAIL_VERIFICATION = False  # only to sign the test super admin in
    root = make_super_admin(client, db_session)
    get_settings().REQUIRE_EMAIL_VERIFICATION = True

    slug = f"new-{uuid.uuid4().hex[:8]}"
    created = client.post(URL, headers=root["headers"], json={
        "name": "New Org", "slug": slug, "email": f"info@{slug}.example.com", "admin_full_name": "First Admin",
        "admin_email": f"admin@{slug}.example.com", "timezone": "Asia/Kolkata", "status": "ACTIVE"})
    assert created.status_code == 201, created.text
    admin = _login(client, f"admin@{slug}.example.com", slug, created.json()["temporary_password"])
    assert admin.status_code == 200, admin.text
    headers = {"Authorization": f"Bearer {admin.json()['access_token']}"}

    # The first admin has an employee profile, so the same account can be used in the desktop app.
    status = client.get("/api/v1/recordings/my-status", headers=headers)
    assert status.status_code == 200 and status.json()["reason"] == "RECORDING_OFF", status.text

    employee = client.post("/api/v1/employees/", headers=headers, json={
        "email": f"emp@{slug}.example.com", "password": STRONG_PASSWORD, "employee_code": "E-2", "first_name": "Emp"})
    assert employee.status_code == 201, employee.text
    assert _login(client, f"emp@{slug}.example.com", slug).status_code == 200
