"""Security headers, trusted-proxy client IP and the switch that closes public sign-up."""

import pytest
from starlette.requests import Request

from app.api.v1.endpoints.auth import _client_ip
from app.core.config import get_settings
from tests.conftest import STRONG_PASSWORD, make_org

REGISTER = "/api/v1/auth/register"


def fake_request(peer: str, forwarded: str | None = None) -> Request:
    headers = [(b"x-forwarded-for", forwarded.encode())] if forwarded else []
    return Request({"type": "http", "headers": headers, "client": (peer, 5000), "method": "GET", "path": "/"})


def test_responses_carry_security_headers(client):
    response = client.get("/api/v1/health")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["cache-control"] == "no-store"
    assert "strict-transport-security" not in response.headers      # only sent in production


def test_hsts_is_sent_in_production(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "ENVIRONMENT", "production")
    assert "max-age=" in client.get("/api/v1/health").headers["strict-transport-security"]


def test_client_ip_ignores_forwarded_header_by_default(monkeypatch):
    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_HOPS", 0)
    assert _client_ip(fake_request("10.0.0.1", "6.6.6.6")) == "10.0.0.1"


@pytest.mark.parametrize(
    ("hops", "forwarded", "expected"),
    [
        (1, "203.0.113.9", "203.0.113.9"),
        (1, "6.6.6.6, 203.0.113.9", "203.0.113.9"),      # a forged left-hand entry is never used
        (2, "6.6.6.6, 203.0.113.9, 10.1.1.1", "203.0.113.9"),
        (2, "203.0.113.9", "10.0.0.1"),                    # fewer entries than proxies: fall back to the peer
    ],
)
def test_client_ip_behind_trusted_proxies(monkeypatch, hops, forwarded, expected):
    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_HOPS", hops)
    assert _client_ip(fake_request("10.0.0.1", forwarded)) == expected


def test_public_registration_can_be_closed(client, monkeypatch):
    assert make_org(client)["slug"]                                   # open by default
    monkeypatch.setattr(get_settings(), "ALLOW_PUBLIC_REGISTRATION", False)
    response = client.post(REGISTER, json={
        "organization_name": "Closed Co", "organization_slug": "closed-co", "email": "boss@closed.example",
        "password": STRONG_PASSWORD,
    })
    assert response.status_code == 403
    assert "disabled" in response.json()["error"]["message"]
