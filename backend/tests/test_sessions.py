"""Login lockout, refresh-token rotation, logout, password change and admin password reset."""

import hashlib
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.security import hash_refresh_token
from app.models import LoginAttempt, RefreshToken, RevokedAccessToken, User
from tests.conftest import LOGIN_URL, STRONG_PASSWORD, bearer, make_org, make_staff, org_headers

ME = "/api/v1/auth/me"
REFRESH = "/api/v1/auth/refresh"
LOGOUT = "/api/v1/auth/logout"
CHANGE = "/api/v1/auth/change-password"
NEW_PASSWORD = "N3w!Different-Passphrase-77"


def do_login(client: TestClient, org: dict, password: str = STRONG_PASSWORD, email: str | None = None):
    return client.post(
        LOGIN_URL,
        json={"email": email or org["admin_email"], "password": password, "organization_slug": org["slug"]},
    )


def login_pair(client: TestClient, org: dict) -> dict:
    response = do_login(client, org)
    assert response.status_code == 200, response.text
    return response.json()


# ---- lockout --------------------------------------------------------------------------------
def test_account_is_locked_after_repeated_failures(client: TestClient) -> None:
    org = make_org(client)
    limit = get_settings().LOGIN_MAX_ATTEMPTS
    for _ in range(limit):
        assert do_login(client, org, "Wrong-Password-123!").status_code == 401
    locked = do_login(client, org, "Wrong-Password-123!")
    assert locked.status_code == 429
    assert locked.json()["error"]["code"] == "too_many_requests"
    assert 1 <= int(locked.headers["retry-after"]) <= get_settings().LOGIN_LOCKOUT_MINUTES * 60
    # even the CORRECT password is refused while locked
    assert do_login(client, org).status_code == 429


def test_lockout_expires_with_time(client: TestClient, db_session) -> None:
    org = make_org(client)
    for _ in range(get_settings().LOGIN_MAX_ATTEMPTS):
        do_login(client, org, "Wrong-Password-123!")
    assert do_login(client, org).status_code == 429
    old = datetime.now(UTC) - timedelta(minutes=get_settings().LOGIN_LOCKOUT_MINUTES + 1)
    for attempt in db_session.query(LoginAttempt).all():
        attempt.attempted_at = old
    db_session.flush()
    assert do_login(client, org).status_code == 200


def test_a_successful_login_resets_the_failure_count(client: TestClient) -> None:
    org = make_org(client)
    for _ in range(get_settings().LOGIN_MAX_ATTEMPTS - 1):
        do_login(client, org, "Wrong-Password-123!")
    assert do_login(client, org).status_code == 200
    for _ in range(get_settings().LOGIN_MAX_ATTEMPTS - 1):  # a fresh allowance
        assert do_login(client, org, "Wrong-Password-123!").status_code == 401


def test_lockout_applies_to_unknown_accounts_too_so_it_leaks_nothing(client: TestClient) -> None:
    org = make_org(client)
    ghost = {"email": "ghost@nowhere.example.com", "password": "Wrong-Password-123!", "organization_slug": org["slug"]}
    statuses = [client.post(LOGIN_URL, json=ghost).status_code for _ in range(get_settings().LOGIN_MAX_ATTEMPTS + 1)]
    assert statuses == [401] * get_settings().LOGIN_MAX_ATTEMPTS + [429]


def test_one_locked_account_does_not_lock_another(client: TestClient) -> None:
    a, b = make_org(client, "a"), make_org(client, "b")
    for _ in range(get_settings().LOGIN_MAX_ATTEMPTS):
        do_login(client, a, "Wrong-Password-123!")
    assert do_login(client, a).status_code == 429
    assert do_login(client, b).status_code == 200


def test_per_ip_limit_blocks_spraying_across_accounts(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    patched = get_settings().model_copy(update={"LOGIN_MAX_ATTEMPTS_PER_IP": 4})
    monkeypatch.setattr("app.services.auth_service.get_settings", lambda: patched)
    org = make_org(client)
    for i in range(4):
        client.post(LOGIN_URL, json={"email": f"user{i}@x.example.com", "password": "Wrong-Password-123!", "organization_slug": org["slug"]})
    assert do_login(client, org).status_code == 429  # a different, valid account - blocked by IP


def test_failed_attempts_store_only_hashes(client: TestClient, db_session) -> None:
    org = make_org(client)
    do_login(client, org, "Wrong-Password-123!")
    # Scoped to THIS account's key: the development database may hold other (real) attempts.
    key = hashlib.sha256(f"{org['slug']}:{org['admin_email']}".lower().encode()).hexdigest()
    attempt = db_session.query(LoginAttempt).filter(LoginAttempt.key_hash == key).one()
    assert len(attempt.key_hash) == 64 and org["admin_email"] not in attempt.key_hash


def test_oversized_passwords_are_rejected_before_hashing(client: TestClient) -> None:
    org = make_org(client)
    assert do_login(client, org, "x" * 5000).status_code == 422


# ---- refresh tokens -----------------------------------------------------------------------------
def test_refresh_rotates_the_pair(client: TestClient) -> None:
    org = make_org(client)
    first = login_pair(client, org)
    response = client.post(REFRESH, json={"refresh_token": first["refresh_token"]})
    assert response.status_code == 200, response.text
    second = response.json()
    assert second["refresh_token"] != first["refresh_token"]
    assert second["access_token"] != first["access_token"]
    assert response.headers["cache-control"] == "no-store"
    assert client.get(ME, headers=bearer(second["access_token"])).status_code == 200


def test_refresh_token_is_stored_only_as_a_hash(client: TestClient, db_session) -> None:
    org = make_org(client)
    pair = login_pair(client, org)
    stored = db_session.query(RefreshToken).filter(RefreshToken.token_hash == hash_refresh_token(pair["refresh_token"])).one()
    assert stored.token_hash == hash_refresh_token(pair["refresh_token"])
    assert pair["refresh_token"] not in stored.token_hash


def test_replaying_a_used_refresh_token_revokes_the_whole_session(client: TestClient) -> None:
    org = make_org(client)
    first = login_pair(client, org)
    second = client.post(REFRESH, json={"refresh_token": first["refresh_token"]}).json()
    # an attacker (or a buggy client) presents the OLD token again
    replay = client.post(REFRESH, json={"refresh_token": first["refresh_token"]})
    assert replay.status_code == 401
    # ...which also kills the legitimate newer token from the same login
    assert client.post(REFRESH, json={"refresh_token": second["refresh_token"]}).status_code == 401


def test_other_logins_are_unaffected_by_a_replay(client: TestClient) -> None:
    org = make_org(client)
    phone, laptop = login_pair(client, org), login_pair(client, org)
    used = client.post(REFRESH, json={"refresh_token": phone["refresh_token"]}).json()
    client.post(REFRESH, json={"refresh_token": phone["refresh_token"]})  # replay on the phone's family
    assert client.post(REFRESH, json={"refresh_token": used["refresh_token"]}).status_code == 401
    assert client.post(REFRESH, json={"refresh_token": laptop["refresh_token"]}).status_code == 200


@pytest.mark.parametrize("token", ["x" * 30, "not-a-token", "a" * 500])
def test_garbage_refresh_tokens_are_rejected(client: TestClient, token: str) -> None:
    assert client.post(REFRESH, json={"refresh_token": token}).status_code in (401, 422)


def test_expired_refresh_token_is_rejected(client: TestClient, db_session) -> None:
    org = make_org(client)
    pair = login_pair(client, org)
    stored = db_session.query(RefreshToken).filter(RefreshToken.token_hash == hash_refresh_token(pair["refresh_token"])).one()
    stored.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    db_session.flush()
    assert client.post(REFRESH, json={"refresh_token": pair["refresh_token"]}).status_code == 401


def test_refresh_fails_for_a_disabled_user(client: TestClient, db_session) -> None:
    org = make_org(client)
    pair = login_pair(client, org)
    db_session.get(User, uuid.UUID(org["admin"]["id"])).is_active = False
    db_session.flush()
    assert client.post(REFRESH, json={"refresh_token": pair["refresh_token"]}).status_code == 401


def test_a_refresh_token_is_not_an_access_token(client: TestClient) -> None:
    org = make_org(client)
    pair = login_pair(client, org)
    assert client.get(ME, headers=bearer(pair["refresh_token"])).status_code == 401


# ---- logout ---------------------------------------------------------------------------------------
def test_logout_with_refresh_token_ends_the_whole_session(client: TestClient) -> None:
    org = make_org(client)
    pair = login_pair(client, org)
    response = client.post(LOGOUT, json={"refresh_token": pair["refresh_token"]}, headers=bearer(pair["access_token"]))
    assert response.status_code == 200
    assert client.get(ME, headers=bearer(pair["access_token"])).status_code == 401
    assert client.post(REFRESH, json={"refresh_token": pair["refresh_token"]}).status_code == 401


def test_logout_without_body_revokes_only_the_access_token(client: TestClient, db_session) -> None:
    org = make_org(client)
    pair = login_pair(client, org)
    assert client.post(LOGOUT, headers=bearer(pair["access_token"])).status_code == 200
    assert client.get(ME, headers=bearer(pair["access_token"])).status_code == 401
    me = client.get(ME, headers=bearer(login_pair(client, org)["access_token"])).json()
    revoked = db_session.query(RevokedAccessToken).filter(RevokedAccessToken.user_id == uuid.UUID(me["id"])).count()
    assert revoked == 1  # only the logged-out token, not the fresh one just issued


def test_logout_cannot_revoke_someone_elses_refresh_token(client: TestClient) -> None:
    a, b = make_org(client, "a"), make_org(client, "b")
    victim = login_pair(client, b)
    client.post(LOGOUT, json={"refresh_token": victim["refresh_token"]}, headers=bearer(a["token"]))
    assert client.post(REFRESH, json={"refresh_token": victim["refresh_token"]}).status_code == 200


def test_logging_out_twice_is_harmless(client: TestClient) -> None:
    org = make_org(client)
    assert client.post(LOGOUT, headers=bearer(org["token"])).status_code == 200
    assert client.post(LOGOUT, headers=bearer(org["token"])).status_code == 401  # token already dead


# ---- change password ------------------------------------------------------------------------------
def test_change_password_ends_other_sessions_and_keeps_this_one(client: TestClient) -> None:
    org = make_org(client)
    other_device = login_pair(client, org)
    this_device = login_pair(client, org)
    response = client.post(
        CHANGE, json={"current_password": STRONG_PASSWORD, "new_password": NEW_PASSWORD},
        headers=bearer(this_device["access_token"]),
    )
    assert response.status_code == 200, response.text
    fresh = response.json()
    # every older token - access and refresh, on any device - is dead
    for pair in (other_device, this_device):
        assert client.get(ME, headers=bearer(pair["access_token"])).status_code == 401
        assert client.post(REFRESH, json={"refresh_token": pair["refresh_token"]}).status_code == 401
    # the fresh pair works, and so does the new password; the old password does not
    assert client.get(ME, headers=bearer(fresh["access_token"])).status_code == 200
    assert do_login(client, org, NEW_PASSWORD).status_code == 200
    assert do_login(client, org, STRONG_PASSWORD).status_code == 401


def test_change_password_checks_the_current_password(client: TestClient) -> None:
    org = make_org(client)
    response = client.post(
        CHANGE, json={"current_password": "Wrong-Password-123!", "new_password": NEW_PASSWORD}, headers=org_headers(org)
    )
    assert response.status_code == 422
    assert "incorrect" in response.json()["error"]["message"]
    assert do_login(client, org).status_code == 200  # unchanged


def test_change_password_enforces_the_policy_and_difference(client: TestClient) -> None:
    org = make_org(client)
    for new in ("short", "alllowercase-but-long-1", "My-Password-123!", STRONG_PASSWORD):
        response = client.post(CHANGE, json={"current_password": STRONG_PASSWORD, "new_password": new}, headers=org_headers(org))
        assert response.status_code == 422, new
        assert new not in response.text


def test_change_password_requires_authentication_and_is_throttled(client: TestClient) -> None:
    org = make_org(client)
    assert client.post(CHANGE, json={"current_password": STRONG_PASSWORD, "new_password": NEW_PASSWORD}).status_code == 401
    # a stolen access token cannot be used to guess the current password
    statuses = [
        client.post(CHANGE, json={"current_password": f"Guess-{i}-Wrong-Pass!", "new_password": NEW_PASSWORD}, headers=org_headers(org)).status_code
        for i in range(get_settings().LOGIN_MAX_ATTEMPTS + 1)
    ]
    assert statuses[-1] == 429
    assert do_login(client, org).status_code == 429  # the account's login is locked as well


# ---- admin sets an employee's password ---------------------------------------------------------------
def test_admin_can_set_an_employees_password(client: TestClient) -> None:
    org = make_org(client)
    staff = make_staff(client, org, "EMPLOYEE", "E-RESET")
    email = staff["user"]["email"]
    assert client.get(ME, headers=staff["headers"]).status_code == 200
    response = client.post(f"/api/v1/employees/{staff['id']}/set-password", json={"new_password": NEW_PASSWORD}, headers=org_headers(org))
    assert response.status_code == 200, response.text
    assert NEW_PASSWORD not in response.text
    assert client.get(ME, headers=staff["headers"]).status_code == 401  # their session ended
    assert do_login(client, org, NEW_PASSWORD, email=email).status_code == 200
    assert do_login(client, org, STRONG_PASSWORD, email=email).status_code == 401


def test_admin_reset_clears_a_lockout(client: TestClient) -> None:
    org = make_org(client)
    staff = make_staff(client, org, "EMPLOYEE", "E-LOCKED")
    email = staff["user"]["email"]
    for _ in range(get_settings().LOGIN_MAX_ATTEMPTS):
        do_login(client, org, "Wrong-Password-123!", email=email)
    assert do_login(client, org, STRONG_PASSWORD, email=email).status_code == 429
    client.post(f"/api/v1/employees/{staff['id']}/set-password", json={"new_password": NEW_PASSWORD}, headers=org_headers(org))
    assert do_login(client, org, NEW_PASSWORD, email=email).status_code == 200


def test_only_admins_may_set_passwords_and_only_in_their_own_organization(client: TestClient) -> None:
    a, b = make_org(client, "a"), make_org(client, "b")
    a_staff = make_staff(client, a, "EMPLOYEE", "E-A")
    b_manager = make_staff(client, b, "MANAGER", "M-B")
    url = f"/api/v1/employees/{a_staff['id']}/set-password"
    body = {"new_password": NEW_PASSWORD}
    assert client.post(url, json=body).status_code == 401
    assert client.post(url, json=body, headers=a_staff["headers"]).status_code == 403  # an employee cannot
    assert client.post(url, json=body, headers=b_manager["headers"]).status_code == 403  # a manager cannot
    assert client.post(url, json=body, headers=org_headers(b)).status_code == 404  # another org's admin cannot
    assert client.post(url, json={"new_password": "weak"}, headers=org_headers(a)).status_code == 422
    assert do_login(client, a, STRONG_PASSWORD, email=a_staff["user"]["email"]).status_code == 200  # still unchanged
