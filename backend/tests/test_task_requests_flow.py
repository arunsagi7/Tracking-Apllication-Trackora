"""Task requests follow HRMS: the recipient submits a requirement, and only the requester accepts it, sends it back
for rework (keeping the earlier response in the history) or closes it with a reason."""

import base64

import pytest

from tests.conftest import make_staff, org_headers

pytestmark = pytest.mark.usefixtures("without_task_checkin")


TASKS = "/api/v1/tasks"


def _setup(client, org):
    department = client.post("/api/v1/departments/", json={"name": "Design"}, headers=org_headers(org)).json()
    requester = make_staff(client, org, "EMPLOYEE", code="REQ-SENDER", department_id=department["id"])
    recipient = make_staff(client, org, "EMPLOYEE", code="REQ-RECIPIENT", department_id=department["id"])
    task = client.post(f"{TASKS}/", json={
        "task_name": "Prepare design handoff", "department_id": department["id"],
        "assigned_to_employee_id": requester["id"],
    }, headers=org_headers(org))
    assert task.status_code == 201, task.text
    return requester, recipient, task.json()["id"]


def _send(client, requester, recipient, task_id, content="Please prepare the source files"):
    sent = client.post(f"{TASKS}/{task_id}/requests", json={
        "content": content, "recipient_employee_id": recipient["id"],
    }, headers=requester["headers"])
    assert sent.status_code == 201, sent.text
    return sent.json()


def test_request_needs_a_person_not_just_a_department(client, org):
    requester, recipient, task_id = _setup(client, org)
    r = client.post(f"{TASKS}/{task_id}/requests", json={
        "content": "Anyone?", "recipient_department_id": recipient["department_id"],
    }, headers=requester["headers"])
    assert r.status_code in (400, 422), r.text
    assert "select a user" in r.text


def test_respond_rework_and_accept(client, org):
    requester, recipient, task_id = _setup(client, org)
    request = _send(client, requester, recipient, task_id)
    rid = request["id"]
    assert request["decision_status"] == "PENDING" and request["awaiting_response"] is True

    def inbox(person, direction, bucket):
        r = client.get(f"{TASKS}/requests/inbox", params={"direction": direction, "bucket": bucket}, headers=person["headers"])
        assert r.status_code == 200, r.text
        return [item["id"] for item in r.json()]

    assert inbox(recipient, "received", "pending") == [rid]
    assert inbox(requester, "sent", "pending") == [rid]
    assert inbox(requester, "received", "pending") == []
    # An admin's External Request holds only what was sent to the admin (HRMS), not everyone's requests.
    assert client.get(f"{TASKS}/requests/inbox", headers=org_headers(org)).json() == []

    # Nothing to decide before a response, and the recipient can never decide.
    early = client.post(f"{TASKS}/requests/{rid}/decision", json={"decision": "ACCEPT"}, headers=requester["headers"])
    assert early.status_code == 422, early.text
    by_recipient = client.post(f"{TASKS}/requests/{rid}/decision", json={"decision": "ACCEPT"}, headers=recipient["headers"])
    assert by_recipient.status_code == 403, by_recipient.text
    # Only the recipient submits the requirement, and it can't be empty.
    assert client.post(f"{TASKS}/requests/{rid}/respond", json={"content": "x"}, headers=requester["headers"]).status_code == 403
    assert client.post(f"{TASKS}/requests/{rid}/respond", json={"content": " "}, headers=recipient["headers"]).status_code == 422

    first = client.post(f"{TASKS}/requests/{rid}/respond", json={"content": "The first draft is ready"}, headers=recipient["headers"])
    assert first.status_code == 200, first.text
    assert first.json()["awaiting_response"] is False
    again = client.post(f"{TASKS}/requests/{rid}/respond", json={"content": "Changed my mind"}, headers=recipient["headers"])
    assert again.status_code == 409, again.text

    no_text = client.post(f"{TASKS}/requests/{rid}/decision", json={"decision": "REWORK"}, headers=requester["headers"])
    assert no_text.status_code == 422, no_text.text
    rework = client.post(f"{TASKS}/requests/{rid}/decision", json={
        "decision": "REWORK", "rework_content": "Please include the missing department handoff details.",
    }, headers=requester["headers"])
    assert rework.status_code == 200, rework.text
    body = rework.json()
    assert body["decision_status"] == "PENDING" and body["rework_count"] == 1 and body["awaiting_response"] is True
    # The first response stays in the history.
    assert body["response_content"] == "The first draft is ready" and body["responded_at"] is not None

    # The rework response can be a file alone.
    blob = base64.b64encode(b"handoff notes").decode()
    rnd = body["rounds"][0]["id"]
    att = client.post(f"{TASKS}/requests/{rid}/attachments", json={
        "filename": "rework-notes.txt", "content_base64": blob, "kind": "RESPONSE", "round_id": rnd,
    }, headers=recipient["headers"])
    assert att.status_code == 201, att.text
    second = client.post(f"{TASKS}/requests/{rid}/respond", json={"content": ""}, headers=recipient["headers"])
    assert second.status_code == 200, second.text
    assert second.json()["rounds"][0]["responded_at"] is not None
    assert second.json()["response_content"] == "The first draft is ready"

    accepted = client.post(f"{TASKS}/requests/{rid}/decision", json={"decision": "ACCEPT"}, headers=requester["headers"])
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["decision_status"] == "ACCEPTED"
    assert inbox(recipient, "received", "pending") == []
    assert inbox(recipient, "received", "completed") == [rid]
    assert client.post(f"{TASKS}/requests/{rid}/decision", json={"decision": "ACCEPT"},
                       headers=requester["headers"]).status_code == 409


def test_close_needs_a_reason_and_locks_the_request(client, org):
    requester, recipient, task_id = _setup(client, org)
    rid = _send(client, requester, recipient, task_id)["id"]
    assert client.post(f"{TASKS}/requests/{rid}/respond", json={"content": "Done"}, headers=recipient["headers"]).status_code == 200
    no_reason = client.post(f"{TASKS}/requests/{rid}/decision", json={"decision": "REJECT"}, headers=requester["headers"])
    assert no_reason.status_code == 422, no_reason.text
    closed = client.post(f"{TASKS}/requests/{rid}/decision", json={"decision": "REJECT", "rejection_reason": "Not needed now"},
                         headers=requester["headers"])
    assert closed.status_code == 200, closed.text
    assert closed.json()["decision_status"] == "REJECTED" and closed.json()["rejection_reason"] == "Not needed now"
    assert client.post(f"{TASKS}/requests/{rid}/decision", json={"decision": "REWORK", "rework_content": "more"},
                       headers=requester["headers"]).status_code == 409


def test_admin_can_receive_a_request(client, org):
    requester, _recipient, task_id = _setup(client, org)
    sent = client.post(f"{TASKS}/{task_id}/requests", json={
        "content": "Please approve the budget", "recipient_user_id": org["admin"]["id"],
    }, headers=requester["headers"])
    assert sent.status_code == 201, sent.text
    assert sent.json()["recipient_department"] == "Admin"
    inbox = client.get(f"{TASKS}/requests/inbox", params={"direction": "received", "bucket": "pending"}, headers=org_headers(org))
    assert [item["id"] for item in inbox.json()] == [sent.json()["id"]]
    answered = client.post(f"{TASKS}/requests/{sent.json()['id']}/respond", json={"content": "Approved budget attached"},
                           headers=org_headers(org))
    assert answered.status_code == 200, answered.text


def test_request_recipients_lists_department_people_and_admins(client, org):
    requester, recipient, _task_id = _setup(client, org)
    people = client.get(f"{TASKS}/request-recipients", params={"department_id": recipient["department_id"]},
                        headers=requester["headers"])
    assert people.status_code == 200, people.text
    ids = {p["id"] for p in people.json()}
    assert recipient["id"] in ids and requester["id"] not in ids
    admins = client.get(f"{TASKS}/request-recipients", params={"admins": True}, headers=requester["headers"])
    assert admins.status_code == 200, admins.text
    assert [a["id"] for a in admins.json()] == [org["admin"]["id"]]
    assert admins.json()[0]["department_name"] == "Admin"
