"""Token validation: every kind of bad token is a 401, and tokens carry no personal data."""

import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.security import create_access_token, decode_access_token
from app.models import Organization, User
from tests.conftest import bearer, make_org

ME = "/api/v1/auth/me"


def _secret() -> str:
    return get_settings().JWT_SECRET_KEY.get_secret_value()


def _claims(user_id: str, **overrides: object) -> dict:
    now = datetime.now(UTC)
    settings = get_settings()
    claims = {
        "sub": user_id, "iss": settings.JWT_ISSUER, "aud": settings.JWT_AUDIENCE,
        "iat": now, "nbf": now, "exp": now + timedelta(minutes=5), "jti": uuid.uuid4().hex, "typ": "access", "ver": 0,
    }
    claims.update(overrides)
    return {k: v for k, v in claims.items() if v is not None}


def _token(claims: dict, key: str | None = None, algorithm: str = "HS256") -> str:
    return jwt.encode(claims, key or _secret(), algorithm=algorithm)


@pytest.fixture
def admin(client: TestClient) -> dict:
    return make_org(client)


def test_missing_authorization_header(client: TestClient) -> None:
    response = client.get(ME)
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.json()["error"]["message"] == "Not authenticated"


@pytest.mark.parametrize("header", ["Basic dXNlcjpwYXNz", "Bearer", "Bearer ", "token-without-scheme", "bearer"])
def test_wrong_authorization_scheme_or_empty_token(client: TestClient, header: str) -> None:
    assert client.get(ME, headers={"Authorization": header}).status_code == 401


@pytest.mark.parametrize("token", ["abc", "a.b.c", "....", "not.a.jwt", "eyJhbGciOiJIUzI1NiJ9.e30.", "x" * 5000])
def test_malformed_tokens_are_rejected(client: TestClient, token: str) -> None:
    response = client.get(ME, headers=bearer(token))
    assert response.status_code == 401
    assert response.json()["error"]["message"] == "Invalid authentication token"


def test_valid_token_is_accepted(client: TestClient, admin: dict) -> None:
    assert client.get(ME, headers=bearer(admin["token"])).status_code == 200


def test_expired_token_is_rejected(client: TestClient, admin: dict) -> None:
    expired = create_access_token(uuid.UUID(admin["admin"]["id"]), expires_delta=timedelta(seconds=-60)).token
    response = client.get(ME, headers=bearer(expired))
    assert response.status_code == 401
    assert response.json()["error"]["message"] == "Token has expired"


def test_token_signed_with_another_secret_is_rejected(client: TestClient, admin: dict) -> None:
    forged = _token(_claims(admin["admin"]["id"]), key="a-different-secret-that-is-long-enough-123456")
    assert client.get(ME, headers=bearer(forged)).status_code == 401


def test_tampered_payload_is_rejected(client: TestClient, admin: dict) -> None:
    header, _, signature = admin["token"].split(".")
    other = _token(_claims(str(uuid.uuid4()))).split(".")[1]  # a different, validly-encoded payload
    assert client.get(ME, headers=bearer(f"{header}.{other}.{signature}")).status_code == 401


def test_algorithm_none_is_rejected(client: TestClient, admin: dict) -> None:
    unsigned = jwt.encode(_claims(admin["admin"]["id"]), key="", algorithm="none")
    assert client.get(ME, headers=bearer(unsigned)).status_code == 401


@pytest.mark.filterwarnings("ignore:The HMAC key is")
def test_only_the_configured_algorithm_is_accepted(client: TestClient, admin: dict) -> None:
    other_alg = _token(_claims(admin["admin"]["id"]), algorithm="HS512")  # right secret, wrong algorithm
    assert client.get(ME, headers=bearer(other_alg)).status_code == 401


@pytest.mark.parametrize("missing", ["sub", "exp", "iat", "nbf", "iss", "aud", "jti", "typ", "ver"])
def test_token_missing_a_required_claim_is_rejected(client: TestClient, admin: dict, missing: str) -> None:
    claims = _claims(admin["admin"]["id"])
    claims.pop(missing)
    assert client.get(ME, headers=bearer(_token(claims))).status_code == 401


@pytest.mark.parametrize(
    "override",
    [{"aud": "someone-else"}, {"iss": "evil"}, {"typ": "refresh"}, {"sub": "not-a-uuid"}, {"sub": ""}, {"ver": -1}, {"ver": "0"}, {"ver": True}],
)
def test_token_with_wrong_claim_values_is_rejected(client: TestClient, admin: dict, override: dict) -> None:
    claims = _claims(admin["admin"]["id"], **override)
    assert client.get(ME, headers=bearer(_token(claims))).status_code == 401


def test_token_not_yet_valid_is_rejected(client: TestClient, admin: dict) -> None:
    claims = _claims(admin["admin"]["id"], nbf=datetime.now(UTC) + timedelta(minutes=10))
    assert client.get(ME, headers=bearer(_token(claims))).status_code == 401


def test_token_for_an_unknown_user_is_rejected(client: TestClient) -> None:
    assert client.get(ME, headers=bearer(_token(_claims(str(uuid.uuid4()))))).status_code == 401


def test_token_payload_contains_no_personal_data(admin: dict) -> None:
    payload = jwt.decode(admin["token"], options={"verify_signature": False})
    assert set(payload) == {"sub", "iss", "aud", "iat", "nbf", "exp", "jti", "typ", "ver"}
    flat = str(payload).lower()
    assert admin["admin_email"] not in flat and "password" not in flat and "admin" not in flat.replace("trackora", "")
    claims = decode_access_token(admin["token"])
    assert str(claims.user_id) == admin["admin"]["id"]


def test_deactivated_user_loses_access_immediately(client: TestClient, admin: dict, db_session) -> None:
    db_session.get(User, uuid.UUID(admin["admin"]["id"])).is_active = False
    db_session.flush()
    response = client.get(ME, headers=bearer(admin["token"]))
    assert response.status_code == 403


def test_deactivated_organization_loses_access_immediately(client: TestClient, admin: dict, db_session) -> None:
    db_session.get(Organization, uuid.UUID(admin["id"])).is_active = False
    db_session.flush()
    assert client.get(ME, headers=bearer(admin["token"])).status_code == 403


def test_deleted_user_token_stops_working(client: TestClient, admin: dict, db_session) -> None:
    other = make_org(client, "second")
    staff_headers = bearer(other["token"])
    db_session.delete(db_session.get(User, uuid.UUID(other["admin"]["id"])))
    db_session.flush()
    assert client.get(ME, headers=staff_headers).status_code == 401


def test_jwt_secret_is_required_and_must_be_strong(monkeypatch: pytest.MonkeyPatch) -> None:
    from pydantic import ValidationError

    from app.core.config import Settings

    monkeypatch.setenv("JWT_SECRET_KEY", "too-short")
    with pytest.raises(ValidationError):
        Settings()
    monkeypatch.setenv("JWT_SECRET_KEY", "change-me-" + "x" * 40)
    with pytest.raises(ValidationError):
        Settings()
    monkeypatch.delenv("JWT_SECRET_KEY")
    monkeypatch.setattr(Settings, "model_config", {**Settings.model_config, "env_file": None})
    with pytest.raises(ValidationError):
        Settings()
