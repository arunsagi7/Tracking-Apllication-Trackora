"""Organization-wide automatic clock-in: the backend setting, its API exposure and tenant/RBAC rules.

These cover the server side of the feature. The desktop trigger logic (when the app auto-clocks-in,
dedupe, offline safety, policy-acceptance gate) is tested in the Windows test project.

Default organization rules (no settings saved): UTC, Mon-Fri, 09:00-18:00. 2026-11-02 is a MONDAY.
"""

import uuid
from datetime import UTC, datetime

import pytest

from app.core import clock
from tests.conftest import make_org, make_staff, org_headers

BASE = "/api/v1/attendance"
MON = "2026-11-02"


def at(value: str) -> datetime:
    return datetime.fromisoformat(value).replace(tzinfo=UTC)


@pytest.fixture
def set_now(monkeypatch):
    def _set(value: str) -> None:
        moment = at(value)
        monkeypatch.setattr(clock, "utcnow", lambda: moment)

    return _set


def status_of(client, who):
    r = client.get(f"{BASE}/my-status", headers=who["headers"])
    assert r.status_code == 200, r.text
    return r.json()


def get_settings(client, who):
    r = client.get(f"{BASE}/settings", headers=who["headers"])
    assert r.status_code == 200, r.text
    return r.json()


def put_settings(client, org, **body):
    return client.put(f"{BASE}/settings", json=body, headers=org_headers(org))


# ---- default off -----------------------------------------------------------------------

def test_setting_is_disabled_by_default(client, org):
    """A brand-new organization has auto clock-in OFF, in both the admin settings and the employee status."""
    settings = get_settings(client, {"headers": org_headers(org)})
    assert settings["auto_clock_in_enabled"] is False
    assert settings["is_default"] is True

    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    assert status_of(client, worker)["auto_clock_in"] is False


# ---- admin enable / disable ------------------------------------------------------------

def test_admin_can_enable_and_disable(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")

    assert put_settings(client, org, auto_clock_in_enabled=True).status_code == 200
    assert get_settings(client, {"headers": org_headers(org)})["auto_clock_in_enabled"] is True
    assert status_of(client, worker)["auto_clock_in"] is True

    assert put_settings(client, org, auto_clock_in_enabled=False).status_code == 200
    assert get_settings(client, {"headers": org_headers(org)})["auto_clock_in_enabled"] is False
    assert status_of(client, worker)["auto_clock_in"] is False


def test_enabling_does_not_disturb_other_attendance_rules(client, org):
    """Toggling the new flag leaves the existing rules (timezone, hours) untouched."""
    put_settings(client, org, timezone="Asia/Kolkata", grace_period_minutes=20)
    assert put_settings(client, org, auto_clock_in_enabled=True).status_code == 200
    s = get_settings(client, {"headers": org_headers(org)})
    assert s["auto_clock_in_enabled"] is True
    assert s["timezone"] == "Asia/Kolkata"
    assert s["grace_period_minutes"] == 20


# ---- RBAC ------------------------------------------------------------------------------

def test_non_admins_cannot_change_the_setting(client, org):
    """Only ADMIN may write attendance settings: MANAGER and EMPLOYEE are rejected."""
    manager = make_staff(client, org, "MANAGER", code="M-1")
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")

    assert client.put(f"{BASE}/settings", json={"auto_clock_in_enabled": True},
                      headers=manager["headers"]).status_code == 403
    assert client.put(f"{BASE}/settings", json={"auto_clock_in_enabled": True},
                      headers=worker["headers"]).status_code == 403

    # The setting stayed off.
    assert get_settings(client, {"headers": org_headers(org)})["auto_clock_in_enabled"] is False


def test_employee_cannot_read_settings_but_sees_flag_in_status(client, org):
    """Settings are MANAGER/ADMIN only; an employee still learns the effective flag via my-status."""
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    assert client.get(f"{BASE}/settings", headers=worker["headers"]).status_code == 403
    put_settings(client, org, auto_clock_in_enabled=True)
    assert status_of(client, worker)["auto_clock_in"] is True


# ---- tenant isolation ------------------------------------------------------------------

def test_setting_is_isolated_per_organization(client):
    """Enabling auto clock-in in one organization never leaks into another."""
    org_a = make_org(client, "a")
    org_b = make_org(client, "b")
    worker_a = make_staff(client, org_a, "EMPLOYEE", code="A-1")
    worker_b = make_staff(client, org_b, "EMPLOYEE", code="B-1")

    assert put_settings(client, org_a, auto_clock_in_enabled=True).status_code == 200

    assert status_of(client, worker_a)["auto_clock_in"] is True
    assert status_of(client, worker_b)["auto_clock_in"] is False
    assert get_settings(client, {"headers": org_headers(org_b)})["auto_clock_in_enabled"] is False


# ---- the flag is independent of attendance state --------------------------------------

def test_flag_is_reported_in_every_state(client, org, set_now):
    """auto_clock_in reflects the org setting regardless of NOT_CLOCKED_IN / WORKING / CLOCKED_OUT,
    and a manual clock-out leaves state CLOCKED_OUT (never NOT_CLOCKED_IN) for the rest of the day -
    which is exactly what suppresses the desktop auto clock-in until the next day."""
    put_settings(client, org, auto_clock_in_enabled=True)
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")

    set_now(f"{MON}T09:00:00")
    before = status_of(client, worker)
    assert before["state"] == "NOT_CLOCKED_IN" and before["auto_clock_in"] is True

    assert client.post(f"{BASE}/clock-in", headers=worker["headers"]).status_code == 200
    working = status_of(client, worker)
    assert working["state"] == "WORKING" and working["auto_clock_in"] is True

    set_now(f"{MON}T09:02:00")
    assert client.post(f"{BASE}/clock-out", headers=worker["headers"]).status_code == 200
    after = status_of(client, worker)
    assert after["state"] == "CLOCKED_OUT" and after["auto_clock_in"] is True

    # A manual clock-out keeps state CLOCKED_OUT (never NOT_CLOCKED_IN) for the rest of the day, which is
    # what stops the desktop from auto clocking-in again until tomorrow.
    set_now(f"{MON}T17:00:00")
    end_of_day = status_of(client, worker)
    assert end_of_day["state"] == "CLOCKED_OUT" and end_of_day["auto_clock_in"] is True
    assert end_of_day["auto_clocked_out"] is False


# ---- idempotency: duplicate clock-in cannot create duplicate sessions ------------------

def test_duplicate_clock_in_is_rejected(client, org, set_now):
    """Repeated clock-in (e.g. a retry or duplicate poll) is a 409, so no duplicate work session
    or attendance row is created."""
    put_settings(client, org, auto_clock_in_enabled=True)
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")

    set_now(f"{MON}T09:00:00")
    assert client.post(f"{BASE}/clock-in", headers=worker["headers"]).status_code == 200
    assert client.post(f"{BASE}/clock-in", headers=worker["headers"]).status_code == 409
    assert status_of(client, worker)["state"] == "WORKING"
