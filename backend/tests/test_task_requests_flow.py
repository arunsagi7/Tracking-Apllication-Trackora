"""End-to-end task request send, decision, response, and follow-up flow."""

from tests.conftest import employee_payload, make_staff, org_headers


TASKS = "/api/v1/tasks"


def test_task_request_send_accept_respond_and_follow_up(client, org):
    department = client.post(
        "/api/v1/departments/", json={"name": "Design"}, headers=org_headers(org)
    ).json()
    recipient = make_staff(
        client, org, "EMPLOYEE", code="REQUEST-RECIPIENT", department_id=department["id"]
    )
    task_response = client.post(
        f"{TASKS}/",
        json={
            "task_name": "Prepare design handoff",
            "department_id": department["id"],
            "assigned_to_employee_id": recipient["id"],
        },
        headers=org_headers(org),
    )
    assert task_response.status_code == 201, task_response.text
    task_id = task_response.json()["id"]

    sent = client.post(
        f"{TASKS}/{task_id}/requests",
        json={"content": "Please prepare the source files", "recipient_employee_id": recipient["id"]},
        headers=org_headers(org),
    )
    assert sent.status_code == 201, sent.text
    request_id = sent.json()["id"]
    assert sent.json()["decision_status"] == "PENDING"

    recipient_inbox = client.get(f"{TASKS}/requests/inbox", headers=recipient["headers"])
    assert recipient_inbox.status_code == 200, recipient_inbox.text
    assert [item["id"] for item in recipient_inbox.json()] == [request_id]

    accepted = client.post(
        f"{TASKS}/requests/{request_id}/decision",
        json={"decision": "ACCEPT"},
        headers=recipient["headers"],
    )
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["decision_status"] == "ACCEPTED"

    response = client.post(
        f"{TASKS}/requests/{request_id}/respond",
        json={"content": "The source files are ready"},
        headers=recipient["headers"],
    )
    assert response.status_code == 200, response.text
    assert response.json()["response_content"] == "The source files are ready"

    follow_up = client.post(
        f"{TASKS}/requests/{request_id}/rounds",
        json={"rework_content": "Please include the exported icons too"},
        headers=org_headers(org),
    )
    assert follow_up.status_code == 200, follow_up.text
    assert follow_up.json()["responded_at"] is None
    assert len(follow_up.json()["rounds"]) == 1

    follow_up_response = client.post(
        f"{TASKS}/requests/{request_id}/respond",
        json={"content": "The exported icons are included"},
        headers=recipient["headers"],
    )
    assert follow_up_response.status_code == 200, follow_up_response.text
    assert follow_up_response.json()["rounds"][0]["response_content"] == "The exported icons are included"


def test_requester_cannot_accept_or_answer_their_own_request(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="REQ-1")
    task = client.post(f"{TASKS}/", json={"task_name": "A", "assigned_to_employee_id": worker["id"]},
                       headers=org_headers(org)).json()
    sent = client.post(f"{TASKS}/{task['id']}/requests",
                       json={"content": "Please help", "recipient_employee_id": worker["id"]}, headers=org_headers(org))
    assert sent.status_code == 201, sent.text
    url = f"{TASKS}/requests/{sent.json()['id']}"
    assert client.post(f"{url}/decision", json={"decision": "ACCEPT"}, headers=org_headers(org)).status_code == 403
    assert client.post(f"{url}/respond", json={"content": "done"}, headers=org_headers(org)).status_code == 403
    closed = client.post(f"{url}/decision", json={"decision": "REJECT", "rejection_reason": "Not needed"},
                         headers=org_headers(org))
    assert closed.status_code == 200 and closed.json()["decision_status"] == "REJECTED"
