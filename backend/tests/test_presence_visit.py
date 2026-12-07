"""'Coming to you': walking over to a colleague in the virtual office notifies them (in-app notification)."""

from datetime import UTC, datetime, timedelta

import pytest

from app.core import clock
from tests.conftest import make_org, make_staff, org_headers

PRES = "/api/v1/presence"
NOTIF = "/api/v1/notifications"


@pytest.fixture
def now(monkeypatch):
    moment = {"t": datetime(2026, 12, 7, 10, 0, tzinfo=UTC)}
    monkeypatch.setattr(clock, "utcnow", lambda: moment["t"])
    return moment


def visits(client, who, user_ids):
    return client.post(f"{PRES}/visit", json={"user_ids": [str(u) for u in user_ids]}, headers=who["headers"])


def test_colleague_is_told_who_is_coming(client, org, now):
    walker = make_staff(client, org, "EMPLOYEE", code="V-1")
    colleague = make_staff(client, org, "EMPLOYEE", code="V-2")
    r = visits(client, walker, [colleague["user_id"]])
    assert r.status_code == 200, r.text
    assert r.json() == {"notified": 1}
    items = client.get(f"{NOTIF}/", headers=colleague["headers"]).json()
    assert len(items) == 1
    n = items[0]
    assert n["title"] == "Coming to you"
    assert n["sender_name"] and n["sender_name"] in n["message"]
    assert n["action_url"] == "/me/rooms"


def test_admin_recipient_gets_the_admin_office_link(client, org, now):
    walker = make_staff(client, org, "EMPLOYEE", code="V-3")
    visits(client, walker, [org["admin"]["id"]])
    items = client.get(f"{NOTIF}/", headers=org_headers(org)).json()
    assert items[0]["action_url"] == "/rooms"


def test_one_alert_per_colleague_per_minute(client, org, now):
    walker = make_staff(client, org, "EMPLOYEE", code="V-4")
    colleague = make_staff(client, org, "EMPLOYEE", code="V-5")
    assert visits(client, walker, [colleague["user_id"]]).json() == {"notified": 1}
    now["t"] += timedelta(seconds=30)
    assert visits(client, walker, [colleague["user_id"]]).json() == {"notified": 0}
    now["t"] += timedelta(seconds=31)
    assert visits(client, walker, [colleague["user_id"]]).json() == {"notified": 1}
    assert len(client.get(f"{NOTIF}/", headers=colleague["headers"]).json()) == 2


def test_never_notifies_yourself_or_another_organization(client, org, now):
    walker = make_staff(client, org, "EMPLOYEE", code="V-6")
    other_org = make_org(client, "elsewhere")
    stranger = make_staff(client, other_org, "EMPLOYEE", code="X-1")
    r = visits(client, walker, [walker["user_id"], stranger["user_id"]])
    assert r.json() == {"notified": 0}
    assert client.get(f"{NOTIF}/", headers=stranger["headers"]).json() == []
    assert client.get(f"{NOTIF}/", headers=walker["headers"]).json() == []


def test_several_colleagues_at_once(client, org, now):
    walker = make_staff(client, org, "EMPLOYEE", code="V-7")
    a = make_staff(client, org, "EMPLOYEE", code="V-8")
    b = make_staff(client, org, "MANAGER", code="V-9")
    assert visits(client, walker, [a["user_id"], b["user_id"]]).json() == {"notified": 2}


def test_request_limits(client, org):
    walker = make_staff(client, org, "EMPLOYEE", code="V-10")
    assert client.post(f"{PRES}/visit", json={"user_ids": []}, headers=walker["headers"]).status_code == 422
    too_many = [org["admin"]["id"]] * 11
    assert client.post(f"{PRES}/visit", json={"user_ids": too_many}, headers=walker["headers"]).status_code == 422
    assert client.post(f"{PRES}/visit", json={"user_ids": [org["admin"]["id"]]}).status_code == 401
