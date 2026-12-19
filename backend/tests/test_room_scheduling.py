"""Scheduled rooms (Cosmos port): a room can carry a schedule and auto-deletes 30 min after it."""
from datetime import datetime, timedelta, timezone
from tests.conftest import org_headers

ROOMS = "/api/v1/rooms"


def test_create_with_schedule_and_echo(client, org):
    future_at = (datetime.now(timezone.utc) + timedelta(hours=1)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    r = client.post(
        f"{ROOMS}/",
        json={"name": "Weekly sync", "scheduled_at": future_at},
        headers=org_headers(org),
    )
    assert r.status_code == 201, r.text
    assert r.json()["scheduled_at"] is not None
    # appears in the list with its schedule
    rooms = client.get(f"{ROOMS}/", headers=org_headers(org)).json()["items"]
    assert any(x["scheduled_at"] and x["name"] == "Weekly sync" for x in rooms)


def test_schedule_optional(client, org):
    r = client.post(f"{ROOMS}/", json={"name": "Adhoc"}, headers=org_headers(org))
    assert r.status_code == 201
    assert r.json()["scheduled_at"] is None


def test_scheduled_room_auto_deletes_after_30_minutes(client, org):
    now = datetime.now(timezone.utc).replace(microsecond=0)
    expired_at = (now - timedelta(minutes=31)).isoformat().replace("+00:00", "Z")
    active_at = (now - timedelta(minutes=10)).isoformat().replace("+00:00", "Z")

    expired_room = client.post(
        f"{ROOMS}/",
        json={"name": "Expired Standup", "scheduled_at": expired_at},
        headers=org_headers(org),
    ).json()
    active_room = client.post(
        f"{ROOMS}/",
        json={"name": "Ongoing Standup", "scheduled_at": active_at},
        headers=org_headers(org),
    ).json()

    rooms = client.get(f"{ROOMS}/", headers=org_headers(org)).json()["items"]
    names = [x["name"] for x in rooms]
    assert "Ongoing Standup" in names
    assert "Expired Standup" not in names
    assert client.get(f"{ROOMS}/{expired_room['id']}", headers=org_headers(org)).status_code == 404
    assert client.get(f"{ROOMS}/{active_room['id']}", headers=org_headers(org)).status_code == 200
