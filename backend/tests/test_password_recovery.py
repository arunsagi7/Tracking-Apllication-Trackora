"""Phase C3 - Password recovery: forgot/reset flow, single-use hashed tokens, session invalidation,
MFA preservation, rate limiting, enumeration resistance and organization isolation.
"""

import re
import uuid
from datetime import UTC, datetime, timedelta

import pyotp
import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import hash_refresh_token
from app.integrations.email import MemoryEmailSender
from app.models.security import PasswordResetToken
from tests.conftest import LOGIN_URL, STRONG_PASSWORD, bearer, make_org

AUTH = "/api/v1/auth"
NEW_PASSWORD = "Tr!ckora-New-Pass-99"
_TOKEN_RE = re.compile(r"token=([A-Za-z0-9_\-]+)")


@pytest.fixture(autouse=True)
def _clear_outbox():
    MemoryEmailSender.outbox.clear()
    yield
    MemoryEmailSender.outbox.clear()


def _forgot(client, email, slug):
    return client.post(f"{AUTH}/forgot-password", json={"email": email, "organization_slug": slug})


def _reset_token():
    m = _TOKEN_RE.search(MemoryEmailSender.outbox[-1].body)
    assert m, MemoryEmailSender.outbox[-1].body
    return m.group(1)


def _login(client, email, slug, password):
    return client.post(LOGIN_URL, json={"email": email, "password": password, "organization_slug": slug})


# ---- forgot-password ------------------------------------------------------------------------

def test_forgot_password_sends_email_for_existing_account(client):
    org = make_org(client, "acme")
    r = _forgot(client, org["admin_email"], org["slug"])
    assert r.status_code == 200
    assert len(MemoryEmailSender.outbox) == 1
    assert MemoryEmailSender.outbox[0].to == org["admin_email"]


def test_forgot_password_is_generic_for_unknown_account(client):
    make_org(client, "acme")
    r = _forgot(client, "nobody@nowhere.example.com", "no-such-org")
    assert r.status_code == 200            # same response as a real account (no enumeration)
    assert MemoryEmailSender.outbox == []  # nothing sent


# ---- reset-password -------------------------------------------------------------------------

def test_reset_sets_new_password_and_invalidates_sessions(client):
    org = make_org(client, "acme")
    email, slug = org["admin_email"], org["slug"]
    old_access = org["token"]             # a currently-valid access token for this admin
    _forgot(client, email, slug)
    token = _reset_token()
    r = client.post(f"{AUTH}/reset-password", json={"token": token, "new_password": NEW_PASSWORD})
    assert r.status_code == 200
    # old access token is rejected (token_version bumped)
    assert client.get(f"{AUTH}/me", headers=bearer(old_access)).status_code == 401
    # old password no longer works; new password does
    assert _login(client, email, slug, STRONG_PASSWORD).status_code == 401
    assert _login(client, email, slug, NEW_PASSWORD).status_code == 200


def test_old_refresh_token_is_revoked_after_reset(client):
    org = make_org(client, "acme")
    email, slug = org["admin_email"], org["slug"]
    # obtain a real refresh token via login
    refresh = _login(client, email, slug, STRONG_PASSWORD).json()["refresh_token"]
    _forgot(client, email, slug)
    client.post(f"{AUTH}/reset-password", json={"token": _reset_token(), "new_password": NEW_PASSWORD})
    assert client.post(f"{AUTH}/refresh", json={"refresh_token": refresh}).status_code == 401


def test_reset_token_is_single_use_and_atomic(client):
    org = make_org(client, "acme")
    _forgot(client, org["admin_email"], org["slug"])
    token = _reset_token()
    assert client.post(f"{AUTH}/reset-password", json={"token": token, "new_password": NEW_PASSWORD}).status_code == 200
    assert client.post(f"{AUTH}/reset-password", json={"token": token, "new_password": "Tr!ckora-Other-7"}).status_code == 422


def test_expired_and_unknown_tokens_rejected(client, db_session):
    org = make_org(client, "acme")
    _forgot(client, org["admin_email"], org["slug"])
    token = _reset_token()
    row = db_session.scalar(select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_refresh_token(token)))
    row.expires_at = datetime.now(UTC) - timedelta(hours=1)
    db_session.flush()
    assert client.post(f"{AUTH}/reset-password", json={"token": token, "new_password": NEW_PASSWORD}).status_code == 422
    assert client.post(f"{AUTH}/reset-password", json={"token": "x" * 40, "new_password": NEW_PASSWORD}).status_code == 422


def test_weak_password_keeps_token_usable(client):
    org = make_org(client, "acme")
    email, slug = org["admin_email"], org["slug"]
    _forgot(client, email, slug)
    token = _reset_token()
    weak = client.post(f"{AUTH}/reset-password", json={"token": token, "new_password": "short"})
    assert weak.status_code == 422                     # rejected by the existing password policy
    # the token is still usable with a strong password
    assert client.post(f"{AUTH}/reset-password", json={"token": token, "new_password": NEW_PASSWORD}).status_code == 200


def test_successful_reset_invalidates_other_outstanding_tokens(client):
    org = make_org(client, "acme")
    email, slug = org["admin_email"], org["slug"]
    _forgot(client, email, slug)
    first = _reset_token()
    _forgot(client, email, slug)       # a second request supersedes the first
    second = _reset_token()
    assert first != second
    assert client.post(f"{AUTH}/reset-password", json={"token": second, "new_password": NEW_PASSWORD}).status_code == 200
    # the earlier token can no longer be used
    assert client.post(f"{AUTH}/reset-password", json={"token": first, "new_password": "Tr!ckora-Third-3"}).status_code == 422


# ---- MFA preserved --------------------------------------------------------------------------

def test_mfa_still_enforced_after_reset(client):
    org = make_org(client, "acme")
    email, slug = org["admin_email"], org["slug"]
    admin = bearer(org["token"])
    # enroll MFA
    secret = client.post(f"{AUTH}/mfa/setup", json={"current_password": STRONG_PASSWORD}, headers=admin).json()["secret"]
    client.post(f"{AUTH}/mfa/activate",
                json={"current_password": STRONG_PASSWORD, "code": pyotp.TOTP(secret).now()}, headers=admin)
    # reset the password
    _forgot(client, email, slug)
    client.post(f"{AUTH}/reset-password", json={"token": _reset_token(), "new_password": NEW_PASSWORD})
    # logging in with the NEW password still demands MFA
    body = _login(client, email, slug, NEW_PASSWORD).json()
    assert body["mfa_required"] is True and body["access_token"] is None


# ---- rate limiting --------------------------------------------------------------------------

def test_forgot_password_is_rate_limited_per_account(client, monkeypatch):
    # Per-IP limit set high so only the PER-ACCOUNT limit can trip for repeated requests to one account.
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_PASSWORD_FORGOT_MAX", 1000)
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_PASSWORD_FORGOT_ACCOUNT_MAX", 2)
    org = make_org(client, "acme")
    statuses = [_forgot(client, org["admin_email"], org["slug"]).status_code for _ in range(4)]
    assert 429 in statuses                 # the per-account bucket throttles a targeted account
    # a DIFFERENT account is unaffected by the first account's per-account limit
    other = make_org(client, "beta")
    assert _forgot(client, other["admin_email"], other["slug"]).status_code == 200


def test_forgot_password_is_rate_limited(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_PASSWORD_FORGOT_MAX", 2)
    org = make_org(client, "acme")
    statuses = [_forgot(client, org["admin_email"], org["slug"]).status_code for _ in range(4)]
    assert 429 in statuses


# ---- organization isolation -----------------------------------------------------------------

def test_reset_token_is_per_user_and_org(client):
    a = make_org(client, "a")
    _forgot(client, a["admin_email"], a["slug"])
    token_a = _reset_token()
    b = make_org(client, "b")
    # A's reset token only affects A; B's password is unchanged and A's new password works
    assert client.post(f"{AUTH}/reset-password", json={"token": token_a, "new_password": NEW_PASSWORD}).status_code == 200
    assert _login(client, a["admin_email"], a["slug"], NEW_PASSWORD).status_code == 200
    assert _login(client, b["admin_email"], b["slug"], STRONG_PASSWORD).status_code == 200   # B untouched
