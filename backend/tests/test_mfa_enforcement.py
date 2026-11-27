"""Phase C4 - Admin MFA enforcement, SUPER_ADMIN reset, emergency recovery, startup validation.

Enforcement is gated by ADMIN_MFA_ENFORCED (default False, so the rest of the suite is unaffected).
Tests that need it on flip it with monkeypatch, matching the rate-limiting tests' pattern.

NOTE: the reset tests write to the mfa_reset_audit_events table (Phase C4 migration
c3f9a1d7e2b4). Run `alembic upgrade head` before running this file.
"""

import uuid

import pyotp
import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.core.config import Settings, get_settings
from app.core.security import hash_password
from app.models.enums import UserRole
from app.models.security import MfaRecoveryCode, MfaResetAuditEvent
from app.models.user import User
from app.services.auth_service import AuthService
from tests.conftest import STRONG_PASSWORD, bearer, login, make_org, make_staff, org_headers

AUTH = "/api/v1/auth"
DEPARTMENTS = "/api/v1/departments/"          # GET = ManagerDep, POST = AdminDep
MFA_KEY_B64 = "WdlfcMhPeNEGdslgxknzMLCuSJDS1c0jXCRPySa4HNw="   # 32 bytes, base64 (test-only)


# ---- helpers --------------------------------------------------------------------------------

def _enroll(client, headers, password=STRONG_PASSWORD):
    """Enroll the user behind ``headers`` in MFA; return (secret, recovery_codes)."""
    r = client.post(f"{AUTH}/mfa/setup", json={"current_password": password}, headers=headers)
    assert r.status_code == 200, r.text
    secret = r.json()["secret"]
    code = pyotp.TOTP(secret).now()
    a = client.post(f"{AUTH}/mfa/activate", json={"current_password": password, "code": code}, headers=headers)
    assert a.status_code == 200, a.text
    return secret, a.json()["recovery_codes"]


def _make_super_admin(client, db_session, slug="platform"):
    platform = make_org(client, slug)
    email = f"root@{platform['slug']}.example.com"
    db_session.add(User(organization_id=uuid.UUID(platform["id"]), email=email,
                        password_hash=hash_password(STRONG_PASSWORD), role=UserRole.SUPER_ADMIN))
    db_session.flush()
    token = login(client, email, platform["slug"])
    user = db_session.scalar(select(User).where(User.email == email))
    return {"org": platform, "email": email, "headers": bearer(token), "token": token, "user": user}


@pytest.fixture
def enforce(monkeypatch):
    monkeypatch.setattr(get_settings(), "ADMIN_MFA_ENFORCED", True)


def make_settings(**over):
    base = dict(SECRET_KEY="x" * 40, JWT_SECRET_KEY="j" * 48,
                DATABASE_URL="postgresql+psycopg://u:p@localhost/db", ENVIRONMENT="production")
    base.update(over)
    return Settings(_env_file=None, **base)


# ---- enforcement: default off (regression safety) -------------------------------------------

def test_default_off_unenrolled_admin_reaches_admin_endpoints(client):
    org = make_org(client, "acme")
    # ManagerDep list and AdminDep create both work for an un-enrolled admin when enforcement is off.
    assert client.get(DEPARTMENTS, headers=org_headers(org)).status_code == 200
    created = client.post(DEPARTMENTS, json={"name": "Engineering"}, headers=org_headers(org))
    assert created.status_code == 201, created.text


# ---- enforcement: on ------------------------------------------------------------------------

def test_enforced_unenrolled_admin_is_blocked(client, enforce):
    org = make_org(client, "acme")
    r = client.get(DEPARTMENTS, headers=org_headers(org))
    assert r.status_code == 403
    assert "mfa_enrollment_required" in r.text
    assert client.post(DEPARTMENTS, json={"name": "X"}, headers=org_headers(org)).status_code == 403


def test_enforced_unenrolled_admin_can_enroll_self_and_logout(client, enforce):
    org = make_org(client, "acme")
    h = org_headers(org)
    # self-profile reachable
    assert client.get(f"{AUTH}/me", headers=h).status_code == 200
    # enrollment reachable despite enforcement, then admin functionality opens up
    _enroll(client, h)
    assert client.get(DEPARTMENTS, headers=h).status_code == 200
    # logout reachable
    assert client.post(f"{AUTH}/logout", headers=h).status_code == 200


def test_enforced_enrolled_admin_allowed(client, enforce):
    org = make_org(client, "acme")
    _enroll(client, org_headers(org))
    assert client.get(DEPARTMENTS, headers=org_headers(org)).status_code == 200


def test_enforced_does_not_affect_manager_or_employee(client, monkeypatch):
    # Build staff BEFORE enforcement so the admin can create them, then turn enforcement on.
    org = make_org(client, "acme")
    manager = make_staff(client, org, role="MANAGER")
    employee = make_staff(client, org, role="EMPLOYEE")
    monkeypatch.setattr(get_settings(), "ADMIN_MFA_ENFORCED", True)
    # Manager (ManagerDep) is not an admin role -> not gated.
    assert client.get(DEPARTMENTS, headers=manager["headers"]).status_code == 200
    # Employee self-profile still works.
    assert client.get(f"{AUTH}/me", headers=employee["headers"]).status_code == 200


# ---- SUPER_ADMIN reset ----------------------------------------------------------------------

def test_super_admin_reset_clears_state_and_invalidates_sessions(client, db_session):
    target = make_org(client, "acme")
    _enroll(client, org_headers(target))
    target_id = uuid.UUID(target["admin"]["id"])

    root = _make_super_admin(client, db_session)
    _enroll(client, root["headers"])

    r = client.post(f"{AUTH}/mfa/reset",
                    json={"user_id": str(target_id), "reason": "lost authenticator and codes"},
                    headers=root["headers"])
    assert r.status_code == 200, r.text
    assert "access_token" not in r.json()                      # not logged in

    db_session.expire_all()
    u = db_session.get(User, target_id)
    assert u.mfa_enabled is False and u.mfa_secret is None and u.mfa_enrolled_at is None
    # recovery codes gone
    assert db_session.scalars(select(MfaRecoveryCode).where(MfaRecoveryCode.user_id == target_id)).first() is None
    # old target session invalidated (token_version bumped)
    assert client.get(f"{AUTH}/me", headers=org_headers(target)).status_code == 401
    # audit row recorded
    audit = db_session.scalars(
        select(MfaResetAuditEvent).where(MfaResetAuditEvent.target_user_id == target_id)).all()
    assert len(audit) == 1 and audit[0].outcome == "SUCCESS" and audit[0].reason


def test_reset_requires_super_admin(client, db_session):
    org = make_org(client, "acme")
    _enroll(client, org_headers(org))                          # an enrolled ADMIN (not SUPER_ADMIN)
    other = make_org(client, "beta")
    r = client.post(f"{AUTH}/mfa/reset",
                    json={"user_id": other["admin"]["id"], "reason": "nope"}, headers=org_headers(org))
    assert r.status_code == 403


def test_reset_requires_actor_to_have_mfa(client, db_session):
    root = _make_super_admin(client, db_session)              # NOT enrolled
    target = make_org(client, "acme")
    _enroll(client, org_headers(target))
    r = client.post(f"{AUTH}/mfa/reset",
                    json={"user_id": target["admin"]["id"], "reason": "x reason"}, headers=root["headers"])
    assert r.status_code == 403


def test_reset_requires_reason(client, db_session):
    root = _make_super_admin(client, db_session)
    _enroll(client, root["headers"])
    target = make_org(client, "acme")
    _enroll(client, org_headers(target))
    r = client.post(f"{AUTH}/mfa/reset", json={"user_id": target["admin"]["id"]}, headers=root["headers"])
    assert r.status_code == 422                               # reason is mandatory (schema)


def test_reset_self_is_blocked_and_audited(client, db_session):
    root = _make_super_admin(client, db_session)
    _enroll(client, root["headers"])
    r = client.post(f"{AUTH}/mfa/reset",
                    json={"user_id": str(root["user"].id), "reason": "trying to self reset"},
                    headers=root["headers"])
    assert r.status_code in (400, 422)
    db_session.expire_all()
    audit = db_session.scalars(
        select(MfaResetAuditEvent).where(MfaResetAuditEvent.target_user_id == root["user"].id)).all()
    assert any(a.outcome == "DENIED" and a.detail == "self-reset not allowed" for a in audit)


def test_reset_target_not_found(client, db_session):
    root = _make_super_admin(client, db_session)
    _enroll(client, root["headers"])
    r = client.post(f"{AUTH}/mfa/reset",
                    json={"user_id": str(uuid.uuid4()), "reason": "ghost user"}, headers=root["headers"])
    assert r.status_code == 404


def test_reset_target_without_mfa_is_rejected(client, db_session):
    root = _make_super_admin(client, db_session)
    _enroll(client, root["headers"])
    target = make_org(client, "acme")                         # target has NOT enrolled
    r = client.post(f"{AUTH}/mfa/reset",
                    json={"user_id": target["admin"]["id"], "reason": "nothing to reset"},
                    headers=root["headers"])
    assert r.status_code in (400, 422)


# ---- emergency recovery: last SUPER_ADMIN via the CLI break-glass core -----------------------

def test_last_super_admin_recovery_via_system_path(client, db_session):
    root = _make_super_admin(client, db_session)
    _enroll(client, root["headers"])
    db_session.expire_all()
    before = db_session.get(User, root["user"].id).token_version

    # This is exactly what scripts/reset_admin_mfa.py calls (actor_is_system=True, no acting user).
    AuthService(db_session).reset_mfa(None, root["user"].id, "lost device and recovery codes",
                                      actor_is_system=True)

    db_session.expire_all()
    u = db_session.get(User, root["user"].id)
    assert u.mfa_enabled is False and u.mfa_secret is None
    assert u.token_version == before + 1
    audit = db_session.scalars(
        select(MfaResetAuditEvent).where(MfaResetAuditEvent.target_user_id == root["user"].id)).all()
    assert any(a.outcome == "SUCCESS" and a.actor_user_id is None and a.detail == "cli break-glass"
               for a in audit)


# ---- production startup validation (fail-closed) --------------------------------------------

def test_production_enforced_without_key_refuses_to_start():
    with pytest.raises(ValidationError):
        make_settings(ADMIN_MFA_ENFORCED=True, MFA_ENCRYPTION_KEY=None)


def test_production_enforced_with_key_starts():
    s = make_settings(ADMIN_MFA_ENFORCED=True, MFA_ENCRYPTION_KEY=MFA_KEY_B64)
    assert s.ADMIN_MFA_ENFORCED is True


def test_non_production_enforced_without_key_is_allowed():
    s = make_settings(ENVIRONMENT="development", ADMIN_MFA_ENFORCED=True, MFA_ENCRYPTION_KEY=None)
    assert s.ADMIN_MFA_ENFORCED is True
