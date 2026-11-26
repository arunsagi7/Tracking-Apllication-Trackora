"""Phase C1 - Admin MFA: enrollment, two-step login, recovery codes, encryption, throttling, isolation.

Rate limiting is off for the general suite (conftest); the throttle test enables it explicitly.
"""

import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pyotp
import pytest

from app.core.config import get_settings
from tests.conftest import LOGIN_URL, STRONG_PASSWORD, bearer, make_org

AUTH = "/api/v1/auth"


def _password_login(client, org):
    return client.post(LOGIN_URL, json={
        "email": org["admin_email"], "password": STRONG_PASSWORD, "organization_slug": org["slug"]})


def _enroll(client, org):
    admin = bearer(org["token"])
    r = client.post(f"{AUTH}/mfa/setup", json={"current_password": STRONG_PASSWORD}, headers=admin)
    assert r.status_code == 200, r.text
    secret = r.json()["secret"]
    code = pyotp.TOTP(secret).now()
    a = client.post(f"{AUTH}/mfa/activate", json={"current_password": STRONG_PASSWORD, "code": code}, headers=admin)
    assert a.status_code == 200, a.text
    return secret, a.json()["recovery_codes"]


# ---- enrollment -----------------------------------------------------------------------------

def test_setup_requires_password_confirmation(client):
    org = make_org(client, "acme")
    admin = bearer(org["token"])
    bad = client.post(f"{AUTH}/mfa/setup", json={"current_password": "not-the-password"}, headers=admin)
    assert bad.status_code == 401                               # stolen session alone cannot enroll
    ok = client.post(f"{AUTH}/mfa/setup", json={"current_password": STRONG_PASSWORD}, headers=admin)
    assert ok.status_code == 200
    assert ok.json()["otpauth_uri"].startswith("otpauth://")
    assert len(ok.json()["secret"]) >= 16


def test_activate_requires_valid_code_and_returns_recovery_codes_once(client):
    org = make_org(client, "acme")
    admin = bearer(org["token"])
    client.post(f"{AUTH}/mfa/setup", json={"current_password": STRONG_PASSWORD}, headers=admin)
    bad = client.post(f"{AUTH}/mfa/activate", json={"current_password": STRONG_PASSWORD, "code": "000000"}, headers=admin)
    assert bad.status_code == 401                               # wrong TOTP rejected
    secret, codes = _enroll(client, make_org(client, "acme2"))
    assert len(codes) == 10 and len(set(codes)) == 10


# ---- two-step login -------------------------------------------------------------------------

def test_non_mfa_login_is_unchanged(client):
    org = make_org(client, "acme")
    body = _password_login(client, org).json()
    assert body["mfa_required"] is False
    assert body["access_token"] and body["refresh_token"] and body["expires_in"]


def test_login_becomes_two_step_after_mfa(client):
    org = make_org(client, "acme")
    _enroll(client, org)
    body = _password_login(client, org).json()
    assert body["mfa_required"] is True
    assert body["mfa_token"] and body["access_token"] is None and body["refresh_token"] is None


def test_mfa_login_with_totp_issues_working_tokens(client):
    org = make_org(client, "acme")
    secret, _ = _enroll(client, org)
    pending = _password_login(client, org).json()["mfa_token"]
    t = client.post(f"{AUTH}/mfa/login", json={"mfa_token": pending, "code": pyotp.TOTP(secret).now()})
    assert t.status_code == 200, t.text
    access = t.json()["access_token"]
    assert access and t.json()["refresh_token"]
    assert client.get(f"{AUTH}/me", headers=bearer(access)).status_code == 200


def test_pending_token_cannot_access_protected_or_refresh_endpoints(client):
    org = make_org(client, "acme")
    _enroll(client, org)
    pending = _password_login(client, org).json()["mfa_token"]
    assert client.get(f"{AUTH}/me", headers=bearer(pending)).status_code == 401         # not an access token
    # rejected at the refresh endpoint: 401 (not a valid refresh token) or 422 (a JWT is longer than the
    # refresh_token max length) - either way the pending token can never be exchanged for a session.
    assert client.post(f"{AUTH}/refresh", json={"refresh_token": pending}).status_code in (401, 422)


def test_invalid_and_expired_pending_tokens_rejected(client):
    org = make_org(client, "acme")
    secret, _ = _enroll(client, org)
    code = pyotp.TOTP(secret).now()
    assert client.post(f"{AUTH}/mfa/login", json={"mfa_token": "x" * 40, "code": code}).status_code == 401
    # a correctly-signed but expired pending token is rejected
    s = get_settings()
    past = datetime.now(UTC) - timedelta(minutes=10)
    payload = {"sub": org["admin"]["id"], "iss": s.JWT_ISSUER, "aud": s.JWT_AUDIENCE, "iat": past, "nbf": past,
               "exp": past + timedelta(minutes=1), "jti": uuid.uuid4().hex, "typ": "mfa_pending", "ver": 0}
    expired = jwt.encode(payload, s.JWT_SECRET_KEY.get_secret_value(), algorithm=s.JWT_ALGORITHM)
    assert client.post(f"{AUTH}/mfa/login", json={"mfa_token": expired, "code": code}).status_code == 401


# ---- recovery codes -------------------------------------------------------------------------

def test_recovery_code_is_single_use(client):
    org = make_org(client, "acme")
    _, codes = _enroll(client, org)
    rc = codes[0]
    pending = _password_login(client, org).json()["mfa_token"]
    assert client.post(f"{AUTH}/mfa/login", json={"mfa_token": pending, "recovery_code": rc}).status_code == 200
    pending2 = _password_login(client, org).json()["mfa_token"]
    assert client.post(f"{AUTH}/mfa/login", json={"mfa_token": pending2, "recovery_code": rc}).status_code == 401


def test_recovery_codes_are_per_user(client):
    a = make_org(client, "a")
    _, codes_a = _enroll(client, a)
    b = make_org(client, "b")
    _enroll(client, b)
    pending_b = _password_login(client, b).json()["mfa_token"]
    # org A's recovery code must not satisfy org B's challenge (tenant / user isolation)
    assert client.post(f"{AUTH}/mfa/login", json={"mfa_token": pending_b, "recovery_code": codes_a[0]}).status_code == 401


# ---- throttling -----------------------------------------------------------------------------

def test_mfa_attempts_are_rate_limited(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_MFA_MAX", 3)
    org = make_org(client, "acme")
    _enroll(client, org)
    pending = _password_login(client, org).json()["mfa_token"]
    statuses = [client.post(f"{AUTH}/mfa/login", json={"mfa_token": pending, "code": f"00000{i}"}).status_code
                for i in range(6)]
    assert 401 in statuses and 429 in statuses                  # wrong codes rejected, then throttled


# ---- encryption at rest ---------------------------------------------------------------------

def test_totp_secret_encryption_roundtrip_and_user_binding():
    from app.core import mfa_crypto
    u1, u2 = uuid.uuid4(), uuid.uuid4()
    blob = mfa_crypto.encrypt_secret("JBSWY3DPEHPK3PXP", u1)
    assert blob != "JBSWY3DPEHPK3PXP"                           # stored ciphertext, not plaintext
    assert mfa_crypto.decrypt_secret(blob, u1) == "JBSWY3DPEHPK3PXP"
    with pytest.raises(mfa_crypto.MfaSecretCorrupt):
        mfa_crypto.decrypt_secret(blob, u2)                     # AAD binds secret to its user
