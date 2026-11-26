"""Application icons: the desktop app sends each program's own icon and product name once; the dashboard reads them."""

import base64
import struct
import zlib

import pytest

from app.core import monitoring_policy as policy
from tests.conftest import make_org, make_staff, org_headers

ICONS = "/api/v1/activity/app-icons"
POL = "/api/v1/monitoring/policy"
READ = "/api/v1/analytics/app-icons"


def png(width: int = 32, height: int = 32) -> bytes:
    """A real, minimal RGBA PNG."""
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\x10\x80\xff\xff" * width for _ in range(height))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def icon(name="chrome", display="Google Chrome", data=None):
    return {"app_name": name, "display_name": display, "png_base64": b64(data if data is not None else png())}


@pytest.fixture
def worker(client, org):
    who = make_staff(client, org, "EMPLOYEE", code="ICN-1")
    assert client.post(f"{POL}/accept", json={"version": policy.POLICY_VERSION}, headers=who["headers"]).status_code == 200
    return who


def test_policy_discloses_icons_and_needs_new_acceptance(client, org):
    who = make_staff(client, org, "EMPLOYEE", code="ICN-P")
    body = client.get(POL, headers=who["headers"]).json()
    assert body["version"] == policy.POLICY_VERSION and body["accepted"] is False
    assert any("icon" in line for line in body["collected"])
    # nothing is accepted before the employee accepts the current policy
    assert client.post(ICONS, json={"icons": [icon()]}, headers=who["headers"]).status_code == 403
    assert client.get(f"{ICONS}/known", headers=who["headers"]).status_code == 403


def test_upload_then_admin_reads_icon_and_product_name(client, org, worker):
    r = client.post(ICONS, json={"icons": [icon(), icon("Code", "Visual Studio Code", png(64, 64))]}, headers=worker["headers"])
    assert r.status_code == 200, r.text
    assert r.json() == {"stored": 2, "already_known": 0, "rejected": []}
    assert client.get(f"{ICONS}/known", headers=worker["headers"]).json() == {"app_names": ["chrome", "code"]}
    items = client.get(READ, headers=org_headers(org)).json()["items"]
    by_name = {i["app_name"]: i for i in items}
    assert by_name["Code"]["display_name"] == "Visual Studio Code"
    assert by_name["chrome"]["icon"] == "data:image/png;base64," + b64(png())


def test_first_upload_wins(client, org, worker):
    client.post(ICONS, json={"icons": [icon()]}, headers=worker["headers"])
    other = make_staff(client, org, "EMPLOYEE", code="ICN-2")
    client.post(f"{POL}/accept", json={"version": policy.POLICY_VERSION}, headers=other["headers"])
    r = client.post(ICONS, json={"icons": [icon("CHROME", "Something else", png(48, 48))]}, headers=other["headers"])
    assert r.json() == {"stored": 0, "already_known": 1, "rejected": []}
    item = client.get(READ, headers=org_headers(org)).json()["items"][0]
    assert item["display_name"] == "Google Chrome" and item["icon"].endswith(b64(png()))


@pytest.mark.parametrize("data, reason", [
    (b"GIF89a" + b"\x00" * 40, "not_png"),
    (png(8, 8), "bad_size"),
    (png(300, 300), "bad_size"),
    (png(64, 16), "bad_size"),
    (png(64, 64) + b"\x00" * (25 * 1024), "too_large"),
])
def test_only_small_real_png_icons_are_accepted(client, worker, data, reason):
    r = client.post(ICONS, json={"icons": [icon(data=data)]}, headers=worker["headers"])
    assert r.status_code == 200
    assert r.json()["stored"] == 0 and r.json()["rejected"] == [{"app_name": "chrome", "reason": reason}]


def test_bad_base64_and_batch_limits(client, worker):
    r = client.post(ICONS, json={"icons": [{"app_name": "x", "png_base64": "not base64!!"}]}, headers=worker["headers"])
    assert r.json()["rejected"][0]["reason"] == "not_base64"
    assert client.post(ICONS, json={"icons": []}, headers=worker["headers"]).status_code == 422
    many = [icon(f"app{i}") for i in range(21)]
    assert client.post(ICONS, json={"icons": many}, headers=worker["headers"]).status_code == 422
    extra = dict(icon(), employee_id="someone-else")
    assert client.post(ICONS, json={"icons": [extra]}, headers=worker["headers"]).status_code == 422


def test_icons_stay_inside_their_organization(client, org, worker):
    client.post(ICONS, json={"icons": [icon()]}, headers=worker["headers"])
    other_org = make_org(client)
    assert client.get(READ, headers=org_headers(other_org)).json() == {"items": []}
    outsider = make_staff(client, other_org, "EMPLOYEE", code="ICN-X")
    client.post(f"{POL}/accept", json={"version": policy.POLICY_VERSION}, headers=outsider["headers"])
    assert client.get(f"{ICONS}/known", headers=outsider["headers"]).json() == {"app_names": []}


def test_reading_icons_needs_manager_or_admin(client, org, worker):
    assert client.get(READ, headers=worker["headers"]).status_code == 403
    manager = make_staff(client, org, "MANAGER", code="ICN-M")
    assert client.get(READ, headers=manager["headers"]).status_code == 200
    # an admin without an employee profile cannot upload
    assert client.post(ICONS, json={"icons": [icon()]}, headers=org_headers(org)).status_code in (400, 422)
