"""Automatic offline clock-out: when the desktop stops sending its heartbeat (laptop off / asleep / no network),
the open work session is closed as of the LAST heartbeat, so time is not counted while the machine is off.

All of this applies ONLY when the organization has automatic clock-in enabled. The clock is driven by a frozen
app clock so "offline for N minutes" is deterministic.
"""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.core import clock
from app.models.attendance import WorkSession
from app.models.enums import SessionStatus
from tests.conftest import bearer, make_staff, org_headers

ATT = "/api/v1/attendance"
GRACE = 180  # AUTO_CLOCKOUT_GRACE_SECONDS default
T0 = datetime(2026, 11, 3, 9, 0, tzinfo=UTC)


@pytest.fixture
def at(monkeypatch):
    def _set(moment: datetime) -> None:
        monkeypatch.setattr(clock, "utcnow", lambda: moment)
    _set(T0)
    return _set


def enable_auto(client, org):
    assert client.put(f"{ATT}/settings", json={"auto_clock_in_enabled": True}, headers=org_headers(org)).status_code == 200


def status(client, who):
    return client.get(f"{ATT}/my-status", headers=who["headers"]).json()


def open_session(db, employee_id):
    return db.scalar(select(WorkSession).where(WorkSession.employee_id == employee_id, WorkSession.status == SessionStatus.ACTIVE))


def test_offline_closes_session_at_last_heartbeat(client, org, at, db_session):
    enable_auto(client, org)
    w = make_staff(client, org, "EMPLOYEE", code="HB-1")
    at(T0)
    client.post(f"{ATT}/clock-in", headers=w["headers"])
    # Heartbeat at 09:02 — still on.
    at(T0 + timedelta(minutes=2))
    assert client.post(f"{ATT}/heartbeat", headers=w["headers"]).json()["state"] == "WORKING"
    # Laptop goes off. Admin opens attendance 10 minutes later → session auto-closed as of 09:02, not 09:12.
    at(T0 + timedelta(minutes=12))
    rows = client.get(f"{ATT}/", headers=org_headers(org)).json()["items"]
    mine = next(r for r in rows if r["employee_code"] == "HB-1")
    assert mine["status"] in ("PRESENT", "LATE", "HALF_DAY")
    assert mine["live_state"] is None  # no longer counted as working
    # 2 minutes of work recorded (09:00 -> 09:02), nothing after.
    assert 110 <= mine["total_work_seconds"] <= 130
    assert open_session(db_session, w["id"]) is None


def test_within_grace_keeps_counting(client, org, at, db_session):
    enable_auto(client, org)
    w = make_staff(client, org, "EMPLOYEE", code="HB-2")
    at(T0)
    client.post(f"{ATT}/clock-in", headers=w["headers"])
    # Only 2 minutes of silence (< 3 min grace): still clocked in.
    at(T0 + timedelta(minutes=2))
    assert status(client, w)["state"] == "WORKING"
    assert open_session(db_session, w["id"]) is not None


def test_heartbeat_keeps_it_alive_indefinitely(client, org, at):
    enable_auto(client, org)
    w = make_staff(client, org, "EMPLOYEE", code="HB-3")
    at(T0)
    client.post(f"{ATT}/clock-in", headers=w["headers"])
    for minute in (2, 4, 6, 8, 10):  # a heartbeat every 2 min keeps it WORKING past the grace
        at(T0 + timedelta(minutes=minute))
        assert client.post(f"{ATT}/heartbeat", headers=w["headers"]).json()["state"] == "WORKING"


def test_status_signals_auto_clocked_out_for_the_app_to_resume(client, org, at):
    enable_auto(client, org)
    w = make_staff(client, org, "EMPLOYEE", code="HB-4")
    at(T0)
    client.post(f"{ATT}/clock-in", headers=w["headers"])
    at(T0 + timedelta(minutes=1))
    client.post(f"{ATT}/heartbeat", headers=w["headers"])
    # Offline past the grace, then the app comes back and pings heartbeat.
    at(T0 + timedelta(minutes=20))
    resumed = client.post(f"{ATT}/heartbeat", headers=w["headers"]).json()
    assert resumed["state"] == "CLOCKED_OUT"
    assert resumed["auto_clocked_out"] is True  # the desktop uses this to auto clock-in again
    # The app then clocks in again: a fresh session, so the 19-minute gap is NOT counted.
    at(T0 + timedelta(minutes=20))
    again = client.post(f"{ATT}/clock-in", headers=w["headers"]).json()
    assert again["state"] == "WORKING"
    assert again["today_work_seconds"] < 150  # only the first minute, gap excluded


def test_manual_clock_out_is_not_auto_clocked_out(client, org, at):
    enable_auto(client, org)
    w = make_staff(client, org, "EMPLOYEE", code="HB-5")
    at(T0)
    client.post(f"{ATT}/clock-in", headers=w["headers"])
    # Heartbeats keep the session alive, then the employee clocks out by hand (within the grace window).
    at(T0 + timedelta(minutes=2))
    client.post(f"{ATT}/heartbeat", headers=w["headers"])
    at(T0 + timedelta(minutes=3))
    client.post(f"{ATT}/clock-out", headers=w["headers"])
    s = status(client, w)
    assert s["state"] == "CLOCKED_OUT" and s["auto_clocked_out"] is False  # app must NOT auto-resume


def test_offline_close_is_off_without_automatic_mode(client, org, at, db_session):
    # Auto clock-in NOT enabled → the old behaviour (session stays open until local midnight) is unchanged.
    w = make_staff(client, org, "EMPLOYEE", code="HB-6")
    at(T0)
    client.post(f"{ATT}/clock-in", headers=w["headers"])
    at(T0 + timedelta(minutes=30))  # long silence, but automatic mode is off
    assert status(client, w)["state"] == "WORKING"
    assert open_session(db_session, w["id"]) is not None


def test_a_web_tab_cannot_keep_the_clock_alive(client, org, at, db_session):
    # my-status (used by the web app too) must NOT refresh the heartbeat; only the desktop heartbeat does.
    enable_auto(client, org)
    w = make_staff(client, org, "EMPLOYEE", code="HB-7")
    at(T0)
    client.post(f"{ATT}/clock-in", headers=w["headers"])
    at(T0 + timedelta(minutes=1))
    client.post(f"{ATT}/heartbeat", headers=w["headers"])
    # Only my-status calls from here on (as a left-open web tab would do), past the grace.
    for minute in (3, 6, 9):
        at(T0 + timedelta(minutes=minute))
        status(client, w)
    at(T0 + timedelta(minutes=9))
    assert status(client, w)["state"] == "CLOCKED_OUT"  # closed despite the web polling
    assert open_session(db_session, w["id"]) is None


def test_next_day_starts_fresh(client, org, at):
    enable_auto(client, org)
    w = make_staff(client, org, "EMPLOYEE", code="HB-8")
    at(T0)
    client.post(f"{ATT}/clock-in", headers=w["headers"])
    at(T0 + timedelta(minutes=1))
    client.post(f"{ATT}/heartbeat", headers=w["headers"])
    # Next day: a fresh clock-in is a new day's attendance.
    at(T0 + timedelta(days=1, hours=0, minutes=5))
    again = client.post(f"{ATT}/clock-in", headers=w["headers"]).json()
    assert again["state"] == "WORKING"
    assert again["today_work_seconds"] < 60
