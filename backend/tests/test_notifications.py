"""In-app notifications (HRMS port, Phase B10).

Task lifecycle events raise an in-app notification for the right user; every query is scoped to the
recipient within their organization, and the actor is never notified about their own action.
Additive: no existing Trackora behaviour is changed.
"""

import pytest

from tests.conftest import make_staff, org_headers

# These tests cover notifications, not the HRMS check-in rule (tested in test_task_hrms_parity.py).
pytestmark = pytest.mark.usefixtures("without_task_checkin")

TASKS = "/api/v1/tasks"
NOTIF = "/api/v1/notifications"


def _assign(client, org, worker) -> str:
    """ADMIN assigns a fresh task to ``worker``; returns the new task id."""
    response = client.post(
        f"{TASKS}/",
        json={"task_name": "Build widget", "assigned_to_employee_id": worker["id"]},
        headers=org_headers(org),
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_assignment_notifies_assignee(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-1")
    task_id = _assign(client, org, worker)

    response = client.get(f"{NOTIF}/", headers=worker["headers"])
    assert response.status_code == 200
    items = response.json()
    assert len(items) == 1
    assert items[0]["event_type"] == "TASK_ASSIGNED"
    assert items[0]["is_read"] is False
    # HRMS deep link: the notification opens the task itself.
    assert items[0]["action_url"] == f"/me/tasks?task={task_id}"


def test_actor_is_not_notified(client, org):
    # The ADMIN performs the assignment, so the ADMIN must not receive a notification for it.
    worker = make_staff(client, org, "EMPLOYEE", code="W-2")
    _assign(client, org, worker)

    response = client.get(f"{NOTIF}/", headers=org_headers(org))
    assert response.status_code == 200
    assert response.json() == []


def test_unread_count(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-3")
    _assign(client, org, worker)

    response = client.get(f"{NOTIF}/unread-count", headers=worker["headers"])
    assert response.status_code == 200
    assert response.json()["unread_count"] == 1


def test_mark_one_read(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-4")
    _assign(client, org, worker)
    notification_id = client.get(f"{NOTIF}/", headers=worker["headers"]).json()[0]["id"]

    assert client.post(f"{NOTIF}/{notification_id}/read", headers=worker["headers"]).status_code == 204
    assert client.get(f"{NOTIF}/unread-count", headers=worker["headers"]).json()["unread_count"] == 0
    # The unread-only filter now returns nothing.
    assert client.get(f"{NOTIF}/?unread_only=true", headers=worker["headers"]).json() == []


def test_mark_all_read(client, org):
    worker = make_staff(client, org, "EMPLOYEE", code="W-5")
    _assign(client, org, worker)
    _assign(client, org, worker)
    assert client.get(f"{NOTIF}/unread-count", headers=worker["headers"]).json()["unread_count"] == 2

    assert client.post(f"{NOTIF}/read-all", headers=worker["headers"]).status_code == 204
    assert client.get(f"{NOTIF}/unread-count", headers=worker["headers"]).json()["unread_count"] == 0


def test_submit_notifies_the_assigner(client, org):
    # When the employee submits, the person who assigned the task (the ADMIN) is notified.
    worker = make_staff(client, org, "EMPLOYEE", code="W-6")
    task_id = _assign(client, org, worker)
    client.post(f"{TASKS}/{task_id}/start", headers=worker["headers"])
    assert (
        client.post(
            f"{TASKS}/{task_id}/submit", json={"employee_remarks": "done"}, headers=worker["headers"]
        ).status_code
        == 200
    )

    items = client.get(f"{NOTIF}/", headers=org_headers(org)).json()
    assert any(n["event_type"] == "TASK_SUBMITTED" for n in items)


def test_notifications_are_recipient_scoped(client, org):
    # A second employee never sees another employee's notifications.
    worker_one = make_staff(client, org, "EMPLOYEE", code="W-7")
    worker_two = make_staff(client, org, "EMPLOYEE", code="W-8")
    _assign(client, org, worker_one)

    assert client.get(f"{NOTIF}/", headers=worker_two["headers"]).json() == []


def test_cannot_mark_another_users_notification_read(client, org):
    worker_one = make_staff(client, org, "EMPLOYEE", code="W-9")
    worker_two = make_staff(client, org, "EMPLOYEE", code="W-10")
    _assign(client, org, worker_one)
    notification_id = client.get(f"{NOTIF}/", headers=worker_one["headers"]).json()[0]["id"]

    # worker_two must not be able to touch worker_one's notification.
    assert client.post(f"{NOTIF}/{notification_id}/read", headers=worker_two["headers"]).status_code == 404
