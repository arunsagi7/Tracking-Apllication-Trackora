"""Screenshots: off by default, only with a fitting acceptance, only during work, encrypted, admin-only and logged."""

import base64
from datetime import timedelta

import pytest
from pydantic import ValidationError
from sqlalchemy import select

from app.core import clock, monitoring_policy as policy
from app.core.config import Settings, get_settings
from app.integrations import storage
from app.models.screenshot import Screenshot, ScreenshotAccessEvent
from app.services.screenshot_service import purge_expired
from tests.conftest import login, make_org, make_staff, org_headers

URL = "/api/v1/screenshots"
POL = "/api/v1/monitoring/policy"
KEY = base64.b64encode(b"s" * 32).decode()
JPEG = b"\xff\xd8\xff\xe0" + b"picture" * 50 + b"\xff\xd9"
BODY = {"jpeg_base64": base64.b64encode(JPEG).decode()}
S3 = dict(S3_ENDPOINT_URL="https://s3.example.com", S3_REGION="r", S3_ACCESS_KEY_ID="id",
          S3_SECRET_ACCESS_KEY="secret", S3_SCREENSHOT_BUCKET="b")


@pytest.fixture
def bucket(monkeypatch) -> dict[str, bytes]:
    """An in-memory bucket behind the real encryption."""
    files: dict[str, bytes] = {}

    class Body:
        def __init__(self, data): self.data = data
        def read(self): return self.data

    def call(action, **kw):
        if action == "put_object":
            files[kw["Key"]] = kw["Body"]
        elif action == "get_object":
            return {"Body": Body(files[kw["Key"]])}
        else:
            files.pop(kw["Key"], None)

    monkeypatch.setattr(storage, "_call", call)
    return files


@pytest.fixture
def on(org, bucket, monkeypatch):
    from pydantic import SecretStr
    s = get_settings()
    monkeypatch.setattr(s, "SCREENSHOT_ENCRYPTION_KEY", SecretStr(KEY))
    monkeypatch.setattr(s, "SCREENSHOT_ORG_SLUGS", org["slug"])
    return org


def accept(client, who):
    version = client.get(POL, headers=who["headers"]).json()["version"]
    assert client.post(f"{POL}/accept", json={"version": version}, headers=who["headers"]).status_code == 200
    return version


def clock_in(client, who):
    assert client.post("/api/v1/attendance/clock-in", headers=who["headers"]).status_code == 200


def send(client, who, body=BODY):
    return client.post(f"{URL}/", json=body, headers=who["headers"])


def ready(client, org, **kw):
    who = make_staff(client, org, **kw)
    accept(client, who)
    clock_in(client, who)
    return who


def test_off_by_default_and_the_policy_is_unchanged(client, org, bucket):
    who = ready(client, org)
    assert client.get(POL, headers=who["headers"]).json()["version"] == policy.POLICY_VERSION
    assert client.get(f"{URL}/my-status", headers=who["headers"]).json()["reason"] == "SCREENSHOTS_OFF"
    assert send(client, who).status_code == 403 and bucket == {}


def test_an_earlier_acceptance_never_covers_screenshots(client, org, bucket, monkeypatch):
    who = ready(client, org)  # accepted the policy that says "no screenshots"
    from pydantic import SecretStr
    monkeypatch.setattr(get_settings(), "SCREENSHOT_ENCRYPTION_KEY", SecretStr(KEY))
    monkeypatch.setattr(get_settings(), "SCREENSHOT_ORG_SLUGS", org["slug"])
    assert client.get(f"{URL}/my-status", headers=who["headers"]).json()["reason"] == "POLICY_NOT_ACCEPTED"
    assert send(client, who).status_code == 403 and bucket == {}
    assert client.get("/api/v1/activity/tracking-status", headers=who["headers"]).json()["reason"] == "POLICY_NOT_ACCEPTED"
    accept(client, who)
    assert send(client, who).status_code == 204 and len(bucket) == 1


def test_policy_wording_says_what_happens_and_no_longer_promises_the_opposite(client, on):
    who = make_staff(client, on)
    body = client.get(POL, headers=who["headers"]).json()
    assert body["version"] == f"{policy.POLICY_VERSION}-s10m30d" and body["accepted"] is False
    assert "every 10 minutes" in body["summary"] and "every 10 minutes" in body["collected"][0]
    assert any("after 30 days" in line for line in body["audit_and_retention"])
    assert not any("never records or stores your screen" in line for line in body["not_collected"])


def test_changing_the_interval_needs_a_new_acceptance(client, on, monkeypatch):
    who = ready(client, on)
    monkeypatch.setattr(get_settings(), "SCREENSHOT_INTERVAL_MINUTES", 5)
    assert send(client, who).status_code == 403


def test_website_tracking_still_works_under_the_screenshot_policy(client, on):
    who = ready(client, on)
    body = client.get("/api/v1/activity/tracking-status", headers=who["headers"]).json()
    assert body["allowed"] is True and body["website_tracking"] is True


def test_other_organizations_are_not_affected(client, on):
    other = make_staff(client, make_org(client, "other"))
    assert client.get(POL, headers=other["headers"]).json()["version"] == policy.POLICY_VERSION


def test_nothing_before_clock_in_on_a_break_or_after_clock_out(client, on, bucket):
    who = make_staff(client, on)
    accept(client, who)
    assert send(client, who).status_code == 403
    clock_in(client, who)
    client.post("/api/v1/attendance/break-start", headers=who["headers"])
    assert client.get(f"{URL}/my-status", headers=who["headers"]).json()["reason"] == "ON_BREAK"
    assert send(client, who).status_code == 403
    client.post("/api/v1/attendance/break-end", headers=who["headers"])
    client.post("/api/v1/attendance/clock-out", headers=who["headers"])
    assert send(client, who).status_code == 403 and bucket == {}


def test_interval_is_enforced(client, on, bucket):
    who = ready(client, on)
    assert send(client, who).status_code == 204
    again = send(client, who)
    assert again.status_code == 429 and "retry-after" in again.headers
    assert 500 < client.get(f"{URL}/my-status", headers=who["headers"]).json()["next_in_seconds"] <= 600
    assert len(bucket) == 1


@pytest.mark.parametrize("data", [b"not a picture", b"\x89PNG\r\n\x1a\n" + b"x" * 50, b"\xff\xd8\xff cut off"])
def test_only_jpeg_is_stored(client, on, bucket, data):
    who = ready(client, on)
    assert send(client, who, {"jpeg_base64": base64.b64encode(data).decode()}).status_code == 422
    assert bucket == {}


def test_the_stored_file_is_encrypted_and_bound_to_its_name(client, on, bucket):
    who = ready(client, on)
    send(client, who)
    (key, blob), = bucket.items()
    assert JPEG not in blob and b"picture" not in blob
    assert storage.decrypt(blob, key) == JPEG
    with pytest.raises(storage.StorageError):
        storage.decrypt(blob, key + "x")


def test_admin_lists_opens_and_deletes_and_it_is_logged(client, on, bucket, db_session):
    who = ready(client, on)
    send(client, who)
    admin = org_headers(on)
    page = client.get(f"{URL}/", headers=admin).json()
    assert page["total"] == 1 and page["items"][0]["employee_code"] == who["employee_code"]
    shot = page["items"][0]["id"]
    image = client.get(f"{URL}/{shot}/image", headers=admin)
    assert image.content == JPEG and image.headers["content-type"] == "image/jpeg"
    assert image.headers["cache-control"] == "no-store"
    assert client.delete(f"{URL}/{shot}", headers=admin).status_code == 204
    assert bucket == {} and client.get(f"{URL}/{shot}/image", headers=admin).status_code == 404
    events = db_session.scalars(select(ScreenshotAccessEvent)).all()
    assert sorted(e.action for e in events) == ["DELETED", "VIEWED"]
    assert {str(e.actor_user_id) for e in events} == {on["admin"]["id"]}


@pytest.mark.parametrize("role", ["EMPLOYEE", "MANAGER"])
def test_only_administrators_can_look(client, on, role):
    who = ready(client, on)
    send(client, who)
    shot = client.get(f"{URL}/", headers=org_headers(on)).json()["items"][0]["id"]
    other = make_staff(client, on, role)
    for path in ("/", f"/{shot}/image"):
        assert client.get(URL + path, headers=other["headers"]).status_code == 403
    assert client.get(f"{URL}/{shot}/image", headers=who["headers"]).status_code == 403


def test_another_organizations_admin_sees_nothing(client, on):
    who = ready(client, on)
    send(client, who)
    shot = client.get(f"{URL}/", headers=org_headers(on)).json()["items"][0]["id"]
    stranger = org_headers(make_org(client, "stranger"))
    assert client.get(f"{URL}/", headers=stranger).json()["total"] == 0
    assert client.get(f"{URL}/{shot}/image", headers=stranger).status_code == 404
    assert client.delete(f"{URL}/{shot}", headers=stranger).status_code == 404


def test_expired_screenshots_are_hidden_and_purged(client, on, bucket, db_session, monkeypatch):
    who = ready(client, on)
    send(client, who)
    real = clock.utcnow
    monkeypatch.setattr(clock, "utcnow", lambda: real() + timedelta(days=31))
    assert purge_expired(db_session) == 1
    assert bucket == {} and db_session.scalar(select(Screenshot)) is None


def test_purge_keeps_the_row_when_the_storage_is_down(client, on, db_session, monkeypatch):
    who = ready(client, on)
    send(client, who)

    def down(*_a, **_k):
        raise storage.StorageError("down")

    monkeypatch.setattr(storage, "delete", down)
    real = clock.utcnow
    monkeypatch.setattr(clock, "utcnow", lambda: real() + timedelta(days=31))
    assert purge_expired(db_session) == 0
    assert db_session.scalar(select(Screenshot)) is not None


def test_storage_outage_is_a_503_and_saves_no_row(client, on, db_session, monkeypatch):
    who = ready(client, on)

    def down(*_a, **_k):
        raise storage.StorageError("down")

    monkeypatch.setattr(storage, "put", down)
    assert send(client, who).status_code == 503
    assert db_session.scalar(select(Screenshot)) is None


def _settings(**kw):
    return Settings(_env_file=None, SECRET_KEY="x" * 40, JWT_SECRET_KEY="y" * 64, DATABASE_URL="postgresql://u:p@h/d", **kw)


def test_configuration_is_checked_at_start():
    assert _settings().storage_configured is False
    assert _settings(**S3).storage_configured is True
    with pytest.raises(ValidationError, match="S3_REGION"):
        _settings(**{k: v for k, v in S3.items() if k != "S3_REGION"})
    with pytest.raises(ValidationError, match="SCREENSHOT_ENCRYPTION_KEY"):
        _settings(**S3, SCREENSHOT_ORG_SLUGS="acme")
    with pytest.raises(ValidationError, match="32 bytes"):
        _settings(**S3, SCREENSHOT_ENCRYPTION_KEY="c2hvcnQ=")
    assert _settings(**S3, SCREENSHOT_ENCRYPTION_KEY=KEY, SCREENSHOT_ORG_SLUGS=" Acme, b ").screenshot_org_slugs == {"acme", "b"}


# ---- staff who have left -------------------------------------------------------------------------


@pytest.mark.parametrize("role", ["EMPLOYEE", "MANAGER"])
def test_inactive_staff_cannot_sign_in_or_use_the_api(client, org, role):
    who = make_staff(client, org, role)
    assert client.put(f"/api/v1/employees/{who['id']}", json={"employment_status": "INACTIVE"},
                      headers=org_headers(org)).status_code == 200
    assert client.get("/api/v1/auth/me", headers=who["headers"]).status_code == 403
    assert client.get("/api/v1/chat/contacts", headers=who["headers"]).status_code == 403
    from tests.conftest import LOGIN_URL, STRONG_PASSWORD
    creds = {"email": who["user"]["email"], "password": STRONG_PASSWORD, "organization_slug": org["slug"]}
    assert client.post(LOGIN_URL, json=creds).status_code == 401
    client.put(f"/api/v1/employees/{who['id']}", json={"employment_status": "ACTIVE"}, headers=org_headers(org))
    assert login(client, creds["email"], org["slug"])
