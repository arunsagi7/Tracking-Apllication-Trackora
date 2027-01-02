"""Screen recordings: off by default, only with a fitting acceptance, only during work, encrypted, admin-only and logged."""

import base64
import os
import uuid
from datetime import datetime, timedelta

import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pydantic import SecretStr, ValidationError
from sqlalchemy import select

from app.core import clock, monitoring_policy as policy
from app.core.config import Settings, get_settings
from app.integrations import storage
from app.models.recording import Recording, RecordingAccessEvent
from app.services.recording_service import purge_expired
from tests.conftest import make_org, make_staff, org_headers

URL = "/api/v1/recordings"
POL = "/api/v1/monitoring/policy"
KEY = base64.b64encode(b"s" * 32).decode()
VIDEO = b"\x00\x00\x00\x18ftypmp42" + b"frames" * 100
S3 = dict(S3_ENDPOINT_URL="https://s3.eu-central-1.s4.mega.io", S3_REGION="eu-central-1", S3_ACCESS_KEY_ID="id",
          S3_SECRET_ACCESS_KEY="secret", S3_SCREENSHOT_BUCKET="bucket")


@pytest.fixture
def at(monkeypatch):
    """Moves the server clock; starts at the real time so access tokens stay valid."""
    start = clock.utcnow().replace(hour=9, minute=0, second=0, microsecond=0)

    def move(minutes: float = 0, days: int = 0) -> datetime:
        moment = start + timedelta(minutes=minutes, days=days)
        monkeypatch.setattr(clock, "utcnow", lambda: moment)
        return moment

    move()
    return move


@pytest.fixture
def files(monkeypatch, tmp_path):
    monkeypatch.setattr(get_settings(), "LOCAL_OBJECT_STORAGE_DIR", tmp_path)
    monkeypatch.setattr(get_settings(), "SCREENSHOT_ENCRYPTION_KEY", SecretStr(KEY))
    return lambda: [p for p in tmp_path.rglob("*.bin")]


@pytest.fixture
def on(org, files, monkeypatch, at):
    monkeypatch.setattr(get_settings(), "RECORDING_ORG_SLUGS", org["slug"])
    return org


def accept(client, who):
    version = client.get(POL, headers=who["headers"]).json()["version"]
    assert client.post(f"{POL}/accept", json={"version": version}, headers=who["headers"]).status_code == 200


def attend(client, who, action):
    r = client.post(f"/api/v1/attendance/{action}", headers=who["headers"])
    assert r.status_code == 200, r.text
    return r.json()


def status(client, who):
    return client.get(f"{URL}/my-status", headers=who["headers"]).json()


def ready(client, org, **kw):
    who = make_staff(client, org, **kw)
    accept(client, who)
    who["session"] = attend(client, who, "clock-in")["active_session"]["id"]
    return who


def ask(client, who, start, end, size=len(VIDEO) + 28, client_id=None, session=None):
    return client.post(f"{URL}/tickets", headers=who["headers"], json={
        "client_id": client_id or str(uuid.uuid4()), "work_session_id": session or who["session"],
        "started_at": start.isoformat(), "ended_at": end.isoformat(), "size_bytes": size})


def seal(ticket, data=VIDEO):
    """What the desktop app does: nonce + AES-256-GCM(video), bound to the object's name."""
    nonce = os.urandom(12)
    return nonce + AESGCM(base64.b64decode(ticket["key_base64"])).encrypt(nonce, data, ticket["object_key"].encode())


def put(client, who, ticket, blob):
    return client.put(f"{URL}/{ticket['id']}/content", headers=who["headers"],
                      json={"content_base64": base64.b64encode(blob).decode()})


def upload(client, who, start, end, **kw):
    r = ask(client, who, start, end, **kw)
    assert r.status_code == 200, r.text
    ticket = r.json()
    assert put(client, who, ticket, seal(ticket)).status_code == 204
    assert client.post(f"{URL}/{ticket['id']}/complete", headers=who["headers"]).status_code == 204
    return ticket["id"]


# ---- consent and policy ----------------------------------------------------------------------------
def test_off_by_default_and_the_policy_is_unchanged(client, org, files, at):
    who = ready(client, org)
    now = at(5)
    assert client.get(POL, headers=who["headers"]).json()["version"] == policy.POLICY_VERSION
    assert status(client, who)["reason"] == "RECORDING_OFF"
    assert ask(client, who, now - timedelta(minutes=5), now).status_code == 403


def test_an_earlier_acceptance_never_covers_recording(client, org, files, at, monkeypatch):
    who = ready(client, org)
    monkeypatch.setattr(get_settings(), "RECORDING_ORG_SLUGS", org["slug"])
    now = at(5)
    assert status(client, who)["reason"] == "POLICY_NOT_ACCEPTED"
    assert ask(client, who, now - timedelta(minutes=5), now).status_code == 403
    accept(client, who)
    assert status(client, who)["reason"] == "OK"


def test_policy_says_what_happens_and_no_longer_promises_the_opposite(client, on):
    who = make_staff(client, on)
    body = client.get(POL, headers=who["headers"]).json()
    assert body["version"] == f"{policy.POLICY_VERSION}-r7d" and body["accepted"] is False
    assert "records a video" in body["summary"] and "continuous video" in body["collected"][0]
    assert any("after 7 days" in line for line in body["audit_and_retention"])
    text = " ".join(body["not_collected"] + body["screen_sharing"])
    assert "never records" not in text and "not recorded or saved" not in text and "screen recordings" not in text


@pytest.mark.parametrize("base", [policy.POLICY_VERSION, policy.DIRECT_POLICY_VERSION])
def test_policy_versions_combine(base):
    both = policy.with_recording(policy.with_screenshots(base, 10, 30), 365)
    assert policy.covers_recording(both) and policy.covers_screenshots(both) and policy.base_version(both) == base
    assert not policy.covers_recording(policy.with_screenshots(base, 10, 30))
    assert not policy.covers_screenshots(policy.with_recording(base, 7)) and len(both) <= 32


def test_changing_the_retention_needs_a_new_acceptance(client, on, monkeypatch):
    who = ready(client, on)
    monkeypatch.setattr(get_settings(), "RECORDING_RETENTION_DAYS", 30)
    assert status(client, who)["reason"] == "POLICY_NOT_ACCEPTED"


def test_activity_tracking_still_works_under_the_recording_policy(client, on):
    who = ready(client, on)
    body = client.get("/api/v1/activity/tracking-status", headers=who["headers"]).json()
    assert body["allowed"] is True and body["website_tracking"] is True


def test_other_organizations_are_not_affected(client, on):
    other = make_staff(client, make_org(client, "other"))
    assert client.get(POL, headers=other["headers"]).json()["version"] == policy.POLICY_VERSION


# ---- only during work ------------------------------------------------------------------------------
def test_status_follows_the_work_session(client, on):
    who = make_staff(client, on)
    accept(client, who)
    assert status(client, who)["reason"] == "NOT_CLOCKED_IN"
    attend(client, who, "clock-in")
    body = status(client, who)
    assert body["allowed"] is True and body["segment_seconds"] == 300 and body["work_session_id"]
    attend(client, who, "break-start")
    assert status(client, who)["reason"] == "ON_BREAK"
    attend(client, who, "break-end")
    attend(client, who, "clock-out")
    assert status(client, who)["allowed"] is False


def test_segments_outside_work_or_over_a_break_are_refused(client, on, at):
    who = ready(client, on)
    t = at(10)
    attend(client, who, "break-start")
    at(20)
    attend(client, who, "break-end")
    at(25)
    attend(client, who, "clock-out")
    m = timedelta(minutes=1)
    assert ask(client, who, t - 11 * m, t - 9 * m).status_code == 422       # starts before clock-in
    assert ask(client, who, t - 2 * m, t + m).status_code == 422            # runs into the break
    assert ask(client, who, t + 3 * m, t + 5 * m).status_code == 422        # inside the break
    assert ask(client, who, t + 9 * m, t + 12 * m).status_code == 422       # starts in the break
    assert ask(client, who, t + 13 * m, t + 17 * m).status_code == 422      # ends after clock-out
    assert ask(client, who, t - 4 * m, t).status_code == 200                # right up to the break
    assert ask(client, who, t + 10 * m, t + 15 * m).status_code == 200      # after the break up to clock-out


def test_an_open_break_blocks_too(client, on, at):
    who = ready(client, on)
    t = at(5)
    attend(client, who, "break-start")
    at(9)
    assert ask(client, who, t, t + timedelta(minutes=3)).status_code == 422


def test_length_size_and_age_limits(client, on, at):
    who = ready(client, on)
    t = at(20)
    m = timedelta(minutes=1)
    assert ask(client, who, t - 7 * m, t).status_code == 422                 # longer than a segment
    assert ask(client, who, t, t).status_code == 422
    assert ask(client, who, t - m, t, size=90_000_000).status_code == 422    # far more than one minute needs
    at(21)
    attend(client, who, "clock-out")
    at(days=8)
    assert ask(client, who, t - m, t).status_code == 422


def test_nobody_can_record_into_another_persons_session(client, on, at):
    a, b = ready(client, on), ready(client, on)
    t = at(5)
    assert ask(client, a, t - timedelta(minutes=5), t, session=b["session"]).status_code == 404
    ticket = ask(client, a, t - timedelta(minutes=5), t).json()
    assert put(client, b, ticket, b"x" * (len(VIDEO) + 28)).status_code == 404
    assert client.post(f"{URL}/{ticket['id']}/complete", headers=b["headers"]).status_code == 404


def test_the_same_time_is_stored_once(client, on, at, db_session):
    who = ready(client, on)
    t = at(5)
    cid = str(uuid.uuid4())
    first = upload(client, who, t - timedelta(minutes=5), t, client_id=cid)
    again = ask(client, who, t - timedelta(minutes=5), t, client_id=cid).json()   # the app never saw the answer
    assert again["id"] == first and again["already_uploaded"] is True and again["key_base64"] == ""
    assert ask(client, who, t - timedelta(minutes=3), t).status_code == 409
    assert len(db_session.scalars(select(Recording)).all()) == 1


# ---- storage ---------------------------------------------------------------------------------------
def test_stored_file_is_encrypted_with_its_own_key(client, on, at, files):
    who = ready(client, on)
    t = at(10)
    upload(client, who, t - timedelta(minutes=10), t - timedelta(minutes=5))
    upload(client, who, t - timedelta(minutes=5), t)
    assert len(files()) == 2 and all(b"frames" not in p.read_bytes() for p in files())
    assert storage.object_secret("a") != storage.object_secret("b") != base64.b64decode(KEY)


def test_not_visible_until_it_arrived_complete(client, on, at, db_session):
    who = ready(client, on)
    t = at(5)
    ticket = ask(client, who, t - timedelta(minutes=5), t).json()
    done = f"{URL}/{ticket['id']}/complete"
    assert client.post(done, headers=who["headers"]).status_code == 409
    assert client.get(f"{URL}/sessions", headers=org_headers(on)).json()["total"] == 0
    assert put(client, who, ticket, b"short").status_code == 422
    storage.put_encrypted(ticket["object_key"], b"cut off")
    assert client.post(done, headers=who["headers"]).status_code == 422
    assert db_session.scalar(select(Recording)) is None


def test_cloud_upload_goes_straight_to_the_storage(client, on, at, monkeypatch):
    s = get_settings()
    for k, v in S3.items():
        monkeypatch.setattr(s, k, SecretStr(v) if k == "S3_SECRET_ACCESS_KEY" else v)
    storage._client.cache_clear()
    try:
        who = ready(client, on)
        t = at(5)
        ticket = ask(client, who, t - timedelta(minutes=5), t).json()
        url = ticket["upload_url"]
        assert url.startswith(f"https://s3.eu-central-1.s4.mega.io/bucket/{ticket['object_key']}?")
        assert "X-Amz-Expires=900" in url and "secret" not in url.lower().replace("x-amz-", "")
        assert put(client, who, ticket, seal(ticket)).status_code == 503   # never through this server
        monkeypatch.setattr(storage._client(), "head_object", lambda **_: {"ContentLength": len(VIDEO) + 28}, raising=False)
        assert client.post(f"{URL}/{ticket['id']}/complete", headers=who["headers"]).status_code == 204
    finally:
        storage._client.cache_clear()


def test_recording_stops_when_the_storage_limit_is_reached(client, on, at, monkeypatch, db_session):
    who = ready(client, on)
    t = at(5)
    upload(client, who, t - timedelta(minutes=5), t)
    monkeypatch.setattr(get_settings(), "RECORDING_MAX_STORAGE_GB", 1)
    assert status(client, who)["reason"] == "OK"
    db_session.scalar(select(Recording)).size_bytes = 1024 ** 3
    db_session.flush()
    assert status(client, who)["reason"] == "STORAGE_FULL"


# ---- administrators --------------------------------------------------------------------------------
def test_admin_plays_and_deletes_and_it_is_logged(client, on, at, files, db_session):
    who = ready(client, on)
    t = at(10)
    upload(client, who, t - timedelta(minutes=5), t)
    first = upload(client, who, t - timedelta(minutes=10), t - timedelta(minutes=5))   # arrived later: still first
    admin = org_headers(on)
    page = client.get(f"{URL}/sessions?day={t:%Y-%m-%d}", headers=admin).json()
    assert page["total"] == 1
    row = page["items"][0]
    assert (row["segments"], row["recorded_seconds"], row["employee_code"]) == (2, 600, who["employee_code"])
    parts = client.get(f"{URL}/sessions/{row['work_session_id']}", headers=admin).json()
    assert [p["id"] for p in parts][0] == first
    video = client.get(f"{URL}/{first}/video", headers=admin)
    assert video.content == VIDEO and video.headers["content-type"] == "video/mp4"
    assert video.headers["cache-control"] == "no-store"
    assert client.delete(f"{URL}/{first}", headers=admin).status_code == 204
    assert len(files()) == 1 and client.get(f"{URL}/{first}/video", headers=admin).status_code == 404
    events = db_session.scalars(select(RecordingAccessEvent)).all()
    assert sorted(e.action for e in events) == ["DELETED", "VIEWED"]
    assert client.get(f"{URL}/sessions?day={t - timedelta(days=1):%Y-%m-%d}", headers=admin).json()["total"] == 0


@pytest.mark.parametrize("role", ["EMPLOYEE", "MANAGER"])
def test_only_administrators_can_look(client, on, at, role):
    who = ready(client, on)
    t = at(5)
    rec = upload(client, who, t - timedelta(minutes=5), t)
    other = make_staff(client, on, role)
    for person in (who, other):
        for path in ("/sessions", f"/sessions/{who['session']}", f"/{rec}/video"):
            assert client.get(URL + path, headers=person["headers"]).status_code == 403
        assert client.delete(f"{URL}/{rec}", headers=person["headers"]).status_code == 403
        assert client.get(f"{URL}/settings", headers=person["headers"]).json()["stored_bytes"] is None


def test_another_organizations_admin_sees_nothing(client, on, at):
    who = ready(client, on)
    t = at(5)
    rec = upload(client, who, t - timedelta(minutes=5), t)
    stranger = org_headers(make_org(client, "stranger"))
    assert client.get(f"{URL}/sessions", headers=stranger).json()["total"] == 0
    assert client.get(f"{URL}/sessions/{who['session']}", headers=stranger).json() == []
    assert client.get(f"{URL}/{rec}/video", headers=stranger).status_code == 404
    assert client.delete(f"{URL}/{rec}", headers=stranger).status_code == 404


# ---- retention -------------------------------------------------------------------------------------
def test_expired_recordings_are_purged(client, on, at, files, db_session, monkeypatch):
    who = ready(client, on)
    t = at(5)
    upload(client, who, t - timedelta(minutes=5), t)
    at(days=6)
    assert purge_expired(db_session) == 0
    at(days=8)
    with monkeypatch.context() as m:
        def down(_key):
            raise storage.StorageError("down")
        m.setattr(storage, "delete", down)
        assert purge_expired(db_session) == 0 and db_session.scalar(select(Recording)) is not None
    assert purge_expired(db_session) == 1
    assert files() == [] and db_session.scalar(select(Recording)) is None


def test_uploads_that_were_never_confirmed_are_purged(client, on, at, db_session):
    who = ready(client, on)
    t = at(5)
    ask(client, who, t - timedelta(minutes=5), t)
    at(days=3)
    assert purge_expired(db_session) == 1


def test_configuration_is_checked_at_start():
    def make(**kw):
        return Settings(_env_file=None, SECRET_KEY="x" * 40, JWT_SECRET_KEY="y" * 64, DATABASE_URL="postgresql://u:p@h/d", **kw)
    with pytest.raises(ValidationError, match="RECORDING_ORG_SLUGS"):
        make(ENVIRONMENT="staging", RECORDING_ORG_SLUGS="acme")
    assert make(ENVIRONMENT="development", RECORDING_ORG_SLUGS=" Acme ").recording_org_slugs == {"acme"}
    assert make(ENVIRONMENT="staging", RECORDING_ORG_SLUGS="acme", SCREENSHOT_ENCRYPTION_KEY=KEY, **S3).storage_configured
