"""Scheduled rooms (Cosmos port): a room can carry an optional start time."""
from tests.conftest import org_headers
ROOMS = "/api/v1/rooms"

def test_create_with_schedule_and_echo(client, org):
    r = client.post(f"{ROOMS}/", json={"name": "Weekly sync", "type": "PERMANENT", "capacity": 10,
                    "scheduled_at": "2026-12-05T09:30:00Z"}, headers=org_headers(org))
    assert r.status_code == 201, r.text
    assert r.json()["scheduled_at"].startswith("2026-12-05T09:30:00")
    # appears in the list with its schedule
    rooms = client.get(f"{ROOMS}/", headers=org_headers(org)).json()["items"]
    assert any(x["scheduled_at"] and x["name"] == "Weekly sync" for x in rooms)

def test_schedule_optional(client, org):
    r = client.post(f"{ROOMS}/", json={"name": "Adhoc", "type": "TEMPORARY", "capacity": 5}, headers=org_headers(org))
    assert r.status_code == 201
    assert r.json()["scheduled_at"] is None
