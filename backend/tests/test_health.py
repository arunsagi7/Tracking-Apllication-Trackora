from collections.abc import Iterator

from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.database.session import get_db
from app.main import app


def test_health_returns_expected_payload(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "healthy",
        "application": "Trackora API",
        "version": "1.0.0",
    }


class _BrokenSession:
    def execute(self, *_args: object, **_kwargs: object) -> None:
        raise OperationalError("SELECT 1", {}, Exception("connection refused"))


def _broken_db() -> Iterator[_BrokenSession]:
    yield _BrokenSession()


def test_health_returns_503_when_database_unavailable(client: TestClient) -> None:
    app.dependency_overrides[get_db] = _broken_db
    response = client.get("/api/v1/health")
    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "unhealthy"
    assert body["detail"] == "Database unavailable"
    assert "connection refused" not in response.text  # internals are not leaked
