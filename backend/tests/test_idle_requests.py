"""Idle time -> work: employee gives a reason, an admin/manager approves (counts as work) or rejects (stays idle)."""

import uuid

from tests.conftest import make_org, make_staff, org_headers
from tests.test_activity import ACT, DAY, POL, ready, set_now, state_event, upload, worker  # noqa: F401 (fixtures)

REQ = f"{ACT}/idle/requests"


def summary(client, who):
    s = client.get(f"{ACT}/my-summary?date_from={DAY}&date_to={DAY}", headers=who["headers"]).json()
    return s["total_active_seconds"], s["total_idle_seconds"]


def seed_idle(client, who, sid):
    idle_id = str(uuid.uuid4())
    upload(client, who, sid, states=[
        state_event("ACTIVE", "09:05", "09:20"),
        state_event("IDLE", "09:20", "09:30", eid=idle_id),
    ])
    return idle_id


def ask(client, who, idle_id, reason="Client call on my phone"):
    return client.post(REQ, json={"client_event_id": idle_id, "reason": reason}, headers=who["headers"])


def test_full_flow_approve_counts_the_time_as_work(client, org, ready):
    who, sid = ready
    idle_id = seed_idle(client, who, sid)
    r = ask(client, who, idle_id)
    assert r.status_code == 201, r.text
    req = r.json()
    assert req["status"] == "PENDING" and req["idle_seconds"] == 600 and req["reason"] == "Client call on my phone"
    assert summary(client, who) == (900, 600)  # still idle until someone approves

    # the admin is notified and sees it in the queue
    notes = client.get("/api/v1/notifications/", headers=org_headers(org)).json()
    assert any(n["title"] == "Idle time approval requested" for n in notes)
    queue = client.get(REQ, params={"status": "PENDING"}, headers=org_headers(org)).json()
    assert [q["id"] for q in queue] == [req["id"]]

    timeline = client.get(f"{ACT}/timeline", params={"day": DAY}, headers=who["headers"]).json()["items"]
    idle_item = next(i for i in timeline if i["kind"] == "STATE" and i["client_event_id"] == idle_id)
    assert idle_item["state"] == "IDLE" and idle_item["idle_request_status"] == "PENDING"

    d = client.post(f"{REQ}/{req['id']}/decision", json={"decision": "APPROVE", "note": "ok"}, headers=org_headers(org))
    assert d.status_code == 200, d.text
    assert d.json()["status"] == "APPROVED" and d.json()["admin_note"] == "ok" and d.json()["decided_at"]
    assert summary(client, who) == (1500, 0)  # final classification: work

    timeline = client.get(f"{ACT}/timeline", params={"day": DAY}, headers=who["headers"]).json()["items"]
    idle_item = next(i for i in timeline if i["kind"] == "STATE" and i["client_event_id"] == idle_id)
    assert idle_item["state"] == "ACTIVE" and idle_item["idle_request_status"] == "APPROVED"
    mine = client.get("/api/v1/notifications/", headers=who["headers"]).json()
    assert any(n["title"] == "Idle time approved" for n in mine)

    # decided once only
    again = client.post(f"{REQ}/{req['id']}/decision", json={"decision": "REJECT"}, headers=org_headers(org))
    assert again.status_code == 409


def test_reject_keeps_the_time_idle(client, org, ready):
    who, sid = ready
    idle_id = seed_idle(client, who, sid)
    req = ask(client, who, idle_id).json()
    d = client.post(f"{REQ}/{req['id']}/decision", json={"decision": "REJECT", "note": "No meeting on record"},
                    headers=org_headers(org))
    assert d.status_code == 200 and d.json()["status"] == "REJECTED"
    assert summary(client, who) == (900, 600)
    mine = client.get(f"{REQ}/mine", headers=who["headers"]).json()
    assert mine[0]["status"] == "REJECTED" and mine[0]["admin_note"] == "No meeting on record"
    # one request per idle segment: asking again returns the decided request, it does not reopen it
    assert ask(client, who, idle_id).json()["status"] == "REJECTED"


def test_reason_is_required_and_only_idle_time_qualifies(client, ready):
    who, sid = ready
    idle_id = seed_idle(client, who, sid)
    assert ask(client, who, idle_id, reason="  ").status_code == 422
    active_id = str(uuid.uuid4())
    upload(client, who, sid, states=[state_event("ACTIVE", "09:30", "09:35", eid=active_id)])
    assert ask(client, who, active_id).status_code == 422


def test_employees_cannot_review_or_decide(client, org, ready):
    who, sid = ready
    req = ask(client, who, seed_idle(client, who, sid)).json()
    assert client.get(REQ, headers=who["headers"]).status_code == 403
    assert client.post(f"{REQ}/{req['id']}/decision", json={"decision": "APPROVE"}, headers=who["headers"]).status_code == 403
    assert summary(client, who) == (900, 600)


def test_managers_only_decide_for_their_department_and_never_their_own(client, org, ready):
    who, sid = ready
    dev = client.post("/api/v1/departments/", json={"name": "Dev"}, headers=org_headers(org)).json()["id"]
    ops = client.post("/api/v1/departments/", json={"name": "Ops"}, headers=org_headers(org)).json()["id"]
    client.put(f"/api/v1/employees/{who['id']}", json={"department_id": dev}, headers=org_headers(org))
    same = make_staff(client, org, "MANAGER", code="M-1", department_id=dev)
    elsewhere = make_staff(client, org, "MANAGER", code="M-2", department_id=ops)
    req = ask(client, who, seed_idle(client, who, sid)).json()

    assert client.get(REQ, headers=elsewhere["headers"]).json() == []
    assert client.post(f"{REQ}/{req['id']}/decision", json={"decision": "APPROVE"},
                       headers=elsewhere["headers"]).status_code == 404
    assert [q["id"] for q in client.get(REQ, headers=same["headers"]).json()] == [req["id"]]
    # the department's manager was notified, the other manager was not
    assert any(n["title"] == "Idle time approval requested"
               for n in client.get("/api/v1/notifications/", headers=same["headers"]).json())
    assert not client.get("/api/v1/notifications/", headers=elsewhere["headers"]).json()
    assert client.post(f"{REQ}/{req['id']}/decision", json={"decision": "APPROVE"},
                       headers=same["headers"]).json()["status"] == "APPROVED"


def test_other_organizations_never_see_requests(client, org, ready):
    who, sid = ready
    req = ask(client, who, seed_idle(client, who, sid)).json()
    rival = make_org(client, "rival")
    assert client.get(REQ, headers=org_headers(rival)).json() == []
    assert client.post(f"{REQ}/{req['id']}/decision", json={"decision": "APPROVE"},
                       headers=org_headers(rival)).status_code == 404
