"""SSO handoff: desktop app -> web dashboard single sign-on via a one-time code."""

from fastapi.testclient import TestClient

from tests.conftest import bearer, make_org

HANDOFF = "/api/v1/auth/sso-handoff"
EXCHANGE = "/api/v1/auth/sso-exchange"
ME = "/api/v1/auth/me"


def test_handoff_requires_authentication(client: TestClient) -> None:
    # No bearer token -> cannot mint a handoff code.
    assert client.post(HANDOFF).status_code in (401, 403)


def test_handoff_then_exchange_logs_in(client: TestClient) -> None:
    org = make_org(client)

    minted = client.post(HANDOFF, headers=bearer(org["token"]))
    assert minted.status_code == 200, minted.text
    body = minted.json()
    assert body["expires_in"] > 0
    code = body["code"]

    exchanged = client.post(EXCHANGE, json={"code": code})
    assert exchanged.status_code == 200, exchanged.text
    access = exchanged.json()["access_token"]
    assert access and exchanged.json()["refresh_token"]

    # The exchanged session really is this user.
    me = client.get(ME, headers=bearer(access))
    assert me.status_code == 200, me.text
    assert me.json()["id"] == org["admin"]["id"]


def test_code_is_single_use(client: TestClient) -> None:
    org = make_org(client)
    code = client.post(HANDOFF, headers=bearer(org["token"])).json()["code"]
    assert client.post(EXCHANGE, json={"code": code}).status_code == 200
    # Replaying the same code is rejected.
    assert client.post(EXCHANGE, json={"code": code}).status_code == 401


def test_unknown_code_is_rejected(client: TestClient) -> None:
    assert client.post(EXCHANGE, json={"code": "z" * 40}).status_code == 401
