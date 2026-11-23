from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app, create_app


def test_application_metadata() -> None:
    assert app.title == "Trackora API"
    assert app.version == "1.0.0"


def test_create_app_returns_independent_instances() -> None:
    assert create_app() is not app


def test_settings_use_testing_environment_and_hide_secrets() -> None:
    settings = get_settings()
    assert settings.ENVIRONMENT == "testing"
    assert "test-only-secret-key" not in repr(settings)
    assert "password" not in repr(settings).lower() or "**********" in repr(settings)


def test_root_endpoint(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    body = response.json()
    assert body["application"] == "Trackora API"
    assert body["docs"] == "/docs"


def test_openapi_and_docs_available(client: TestClient) -> None:
    assert client.get("/docs").status_code == 200
    assert "/api/v1/health" in client.get("/openapi.json").json()["paths"]


def test_cors_allows_local_frontend(client: TestClient) -> None:
    response = client.options(
        "/api/v1/health",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_cors_rejects_unknown_origin(client: TestClient) -> None:
    response = client.options(
        "/api/v1/health",
        headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in response.headers


def test_unknown_route_uses_error_envelope(client: TestClient) -> None:
    response = client.get("/api/v1/does-not-exist")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "http_error"


def test_request_id_header_is_returned(client: TestClient) -> None:
    response = client.get("/", headers={"X-Request-ID": "abc123"})
    assert response.headers["X-Request-ID"] == "abc123"
