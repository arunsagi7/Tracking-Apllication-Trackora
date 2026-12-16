"""Website-domain tracking: disclosed in the policy, domain only, fail-closed, organization-scoped."""

import pytest

from app.core import monitoring_policy as policy
from app.core.web_domain import normalize_domain
from tests.conftest import make_org, make_staff, org_headers
from tests.test_activity import ACT, DAY, POL, app_event, ready, set_now, upload, worker  # noqa: F401 (fixtures)


def web_event(start, end, domain, name="chrome"):
    return {**app_event(start, end, name=name), "domain": domain}


@pytest.mark.parametrize("raw, expected", [
    ("mail.google.com", "mail.google.com"),
    ("https://www.Example.com:8080/private/path?q=secret#frag", "example.com"),
    ("user:pw@github.com/arun/repo", "github.com"),
    ("192.168.1.5:3000/admin", "192.168.1.5"),
    ("bücher.de", "xn--bcher-kva.de"),
    ("chrome://settings", None), ("edge://newtab", None), ("about:blank", None), ("file:///C:/x.txt", None),
    ("localhost:5173", None), ("[::1]", None), ("a..b", None), ("-bad.com", None), ("", None), (None, None),
])
def test_normalize_domain_keeps_only_the_host(raw, expected):
    assert normalize_domain(raw) == expected


def test_policy_discloses_website_domains(client, worker):
    body = client.get(POL, headers=worker["headers"]).json()
    assert body["version"] == policy.POLICY_VERSION
    assert any("domain" in line and "never the rest of the address" in line for line in body["collected"])
    assert any("full web addresses" in line for line in body["not_collected"])
    # The standard policy no longer contradicts its own screen-sharing section.
    assert not any("only after you approve" in line for line in body["not_collected"])


def test_tracking_status_reports_website_tracking_after_acceptance(client, ready):
    who, _ = ready
    body = client.get(f"{ACT}/tracking-status", headers=who["headers"]).json()
    assert body["allowed"] is True and body["website_tracking"] is True


def test_only_the_domain_is_stored_and_shown(client, ready, org):
    who, session_id = ready
    r = upload(client, who, session_id, apps=[
        web_event("09:00", "09:20", "https://www.youtube.com/watch?v=abc&t=5"),
        web_event("09:20", "09:30", "chrome://settings"),
        app_event("09:30", "09:40", name="excel"),
    ])
    assert r.status_code == 200 and r.json()["accepted"] == 3, r.text
    items = client.get(f"{ACT}/timeline", params={"day": DAY}, headers=who["headers"]).json()["items"]
    domains = [i["domain"] for i in items if i["kind"] == "APP"]
    assert domains == ["youtube.com", None, None]

    summary = client.get(f"{ACT}/websites", params={"date_from": DAY, "date_to": DAY}, headers=org_headers(org)).json()
    assert summary["websites"] == [{"domain": "youtube.com", "total_seconds": 1200, "employees": 1, "browsers": ["chrome"]}]
    assert summary["total_seconds"] == 1200

    mine = client.get(f"{ACT}/my-summary", params={"date_from": DAY, "date_to": DAY}, headers=who["headers"]).json()
    assert mine["websites"] == [{"domain": "youtube.com", "total_seconds": 1200}]


def test_employees_cannot_read_the_organization_website_summary(client, ready):
    who, _ = ready
    assert client.get(f"{ACT}/websites", headers=who["headers"]).status_code == 403


def test_other_organizations_never_see_the_websites(client, ready):
    who, session_id = ready
    upload(client, who, session_id, apps=[web_event("09:00", "09:10", "github.com")])
    outsider = make_org(client, "other")
    body = client.get(f"{ACT}/websites", params={"date_from": DAY, "date_to": DAY}, headers=org_headers(outsider)).json()
    assert body["websites"] == []


def test_domains_are_dropped_when_the_accepted_policy_does_not_disclose_them(client, ready, org, monkeypatch):
    who, session_id = ready
    monkeypatch.setattr(policy, "WEBSITE_TRACKING_VERSIONS", frozenset({"some-other-version"}))
    assert client.get(f"{ACT}/tracking-status", headers=who["headers"]).json()["website_tracking"] is False
    r = upload(client, who, session_id, apps=[web_event("09:00", "09:10", "github.com")])
    assert r.json()["accepted"] == 1  # the application time is still recorded ...
    items = client.get(f"{ACT}/timeline", params={"day": DAY}, headers=who["headers"]).json()["items"]
    assert [i["domain"] for i in items if i["kind"] == "APP"] == [None]  # ... but the domain is not
    body = client.get(f"{ACT}/websites", params={"date_from": DAY, "date_to": DAY}, headers=org_headers(org)).json()
    assert body["websites"] == []


def test_standard_and_direct_policy_versions_differ():
    assert policy.POLICY_VERSION != policy.DIRECT_POLICY_VERSION
    assert {policy.POLICY_VERSION, policy.DIRECT_POLICY_VERSION} == policy.WEBSITE_TRACKING_VERSIONS


def test_manager_scope_applies(client, ready, org):
    """A department manager without a department sees nobody (same scoping as /activity/apps)."""
    who, session_id = ready
    upload(client, who, session_id, apps=[web_event("09:00", "09:10", "github.com")])
    manager = make_staff(client, org, "MANAGER", code="M-1")
    r = client.get(f"{ACT}/websites", params={"date_from": DAY, "date_to": DAY}, headers=manager["headers"])
    apps = client.get(f"{ACT}/apps", params={"date_from": DAY, "date_to": DAY}, headers=manager["headers"])
    assert r.status_code == apps.status_code
    if r.status_code == 200:
        assert bool(r.json()["websites"]) == bool(apps.json()["apps"])


def test_activity_shows_each_website_inside_its_browser(client, ready, org):
    who, session_id = ready
    r = upload(client, who, session_id, apps=[
        web_event("09:00", "09:30", "https://www.linkedin.com/feed/"),
        web_event("09:30", "09:40", "github.com/org/repo"),
        web_event("09:40", "09:50", "linkedin.com/in/someone", name="msedge"),
        app_event("09:50", "10:00", name="excel"),
    ])
    assert r.status_code == 200 and r.json()["accepted"] == 4, r.text

    report = client.get(f"{ACT}/report", params={"date_from": DAY, "date_to": DAY}, headers=org_headers(org)).json()
    apps = {a["app_name"]: a for a in report["rows"][0]["apps"]}
    assert apps["chrome"]["seconds"] == 2400
    assert apps["chrome"]["websites"] == [{"domain": "linkedin.com", "seconds": 1800}, {"domain": "github.com", "seconds": 600}]
    assert apps["msedge"]["websites"] == [{"domain": "linkedin.com", "seconds": 600}]
    assert apps["excel"]["websites"] == []

    summary = client.get(f"{ACT}/websites", params={"date_from": DAY, "date_to": DAY}, headers=org_headers(org)).json()
    linkedin = next(w for w in summary["websites"] if w["domain"] == "linkedin.com")
    assert linkedin["total_seconds"] == 2400 and linkedin["browsers"] == ["chrome", "msedge"]

    mine = client.get(f"{ACT}/my-summary", params={"date_from": DAY, "date_to": DAY}, headers=who["headers"]).json()
    my_apps = {a["app_name"]: a for a in mine["apps"]}
    assert my_apps["chrome"]["websites"] == [
        {"domain": "linkedin.com", "total_seconds": 1800}, {"domain": "github.com", "total_seconds": 600}]
    assert my_apps["excel"]["websites"] == []
