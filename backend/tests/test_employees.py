import uuid

from fastapi.testclient import TestClient

from tests.conftest import employee_payload

URL = "/api/v1/employees/"


def test_create_employee(client: TestClient, org: dict, headers: dict) -> None:
    dept = client.post("/api/v1/departments/", json={"name": "Engineering"}, headers=headers).json()
    response = client.post(
        URL,
        json=employee_payload(
            "E001", "Asha@Example.com", last_name="Rao", designation="Engineer",
            phone="+91 99999 11111", date_of_joining="2026-01-15", department_id=dept["id"],
        ),
        headers=headers,
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["organization_id"] == org["id"]
    assert body["employment_status"] == "ACTIVE"
    assert body["department"]["name"] == "Engineering"
    assert body["user"]["email"] == "asha@example.com"
    assert body["user"]["role"] == "EMPLOYEE"
    assert body["user_id"] == body["user"]["id"]


def test_password_hash_is_never_returned(client: TestClient, headers: dict) -> None:
    created = client.post(URL, json=employee_payload(), headers=headers)
    assert "password" not in created.text.lower()
    assert "password" not in client.get(URL, headers=headers).text.lower()


def test_duplicate_employee_code_rejected(client: TestClient, headers: dict) -> None:
    assert client.post(URL, json=employee_payload("E001"), headers=headers).status_code == 201
    response = client.post(URL, json=employee_payload("E001", "other@example.com"), headers=headers)
    assert response.status_code == 409
    assert "E001" in response.json()["error"]["message"]


def test_duplicate_email_rejected(client: TestClient, headers: dict) -> None:
    client.post(URL, json=employee_payload("E001", "same@example.com"), headers=headers)
    response = client.post(URL, json=employee_payload("E002", "same@example.com"), headers=headers)
    assert response.status_code == 409


def test_invalid_employee_payloads(client: TestClient, headers: dict) -> None:
    bad = [
        employee_payload(email="nope"),
        employee_payload(code="bad code!"),
        {**employee_payload(), "first_name": ""},
        {**employee_payload(), "employment_status": "FIRED"},
        {**employee_payload(), "password_hash": "x"},
        {**employee_payload(), "phone": "abc"},
    ]
    for payload in bad:
        assert client.post(URL, json=payload, headers=headers).status_code == 422, payload


def test_unknown_department_rejected(client: TestClient, headers: dict) -> None:
    response = client.post(URL, json=employee_payload(department_id=str(uuid.uuid4())), headers=headers)
    assert response.status_code == 422


def test_list_with_pagination_and_filters(client: TestClient, headers: dict) -> None:
    dept = client.post("/api/v1/departments/", json={"name": "Design"}, headers=headers).json()
    client.post(URL, json=employee_payload("E001", department_id=dept["id"]), headers=headers)
    client.post(URL, json=employee_payload("E002", employment_status="ON_LEAVE"), headers=headers)
    client.post(URL, json=employee_payload("E003", employment_status="INACTIVE", department_id=dept["id"]), headers=headers)

    everyone = client.get(URL, headers=headers).json()
    assert everyone["total"] == 3
    assert [e["employee_code"] for e in everyone["items"]] == ["E001", "E002", "E003"]

    page = client.get(URL, params={"page": 2, "page_size": 2}, headers=headers).json()
    assert [e["employee_code"] for e in page["items"]] == ["E003"] and page["pages"] == 2

    by_dept = client.get(URL, params={"department_id": dept["id"]}, headers=headers).json()
    assert by_dept["total"] == 2
    by_status = client.get(URL, params={"employment_status": "ON_LEAVE"}, headers=headers).json()
    assert [e["employee_code"] for e in by_status["items"]] == ["E002"]
    both = client.get(URL, params={"department_id": dept["id"], "employment_status": "INACTIVE"}, headers=headers).json()
    assert [e["employee_code"] for e in both["items"]] == ["E003"]
    assert client.get(URL, params={"employment_status": "BOGUS"}, headers=headers).status_code == 422


def test_get_employee(client: TestClient, headers: dict) -> None:
    created = client.post(URL, json=employee_payload(), headers=headers).json()
    assert client.get(f"{URL}{created['id']}", headers=headers).json()["employee_code"] == "E001"
    assert client.get(f"{URL}{uuid.uuid4()}", headers=headers).status_code == 404


def test_update_employee(client: TestClient, headers: dict) -> None:
    dept = client.post("/api/v1/departments/", json={"name": "Support"}, headers=headers).json()
    created = client.post(URL, json=employee_payload(designation="Intern"), headers=headers).json()
    url = f"{URL}{created['id']}"

    updated = client.put(
        url,
        json={"designation": "Engineer", "employment_status": "ON_LEAVE", "department_id": dept["id"]},
        headers=headers,
    ).json()
    assert updated["designation"] == "Engineer"
    assert updated["employment_status"] == "ON_LEAVE"
    assert updated["department"]["name"] == "Support"
    assert updated["first_name"] == "Asha"  # untouched

    cleared = client.put(url, json={"department_id": None, "designation": None}, headers=headers).json()
    assert cleared["department"] is None and cleared["designation"] is None

    assert client.put(url, json={"first_name": None}, headers=headers).status_code == 422
    assert client.put(url, json={"department_id": str(uuid.uuid4())}, headers=headers).status_code == 422
    assert client.put(f"{URL}{uuid.uuid4()}", json={"first_name": "X"}, headers=headers).status_code == 404


def test_update_cannot_take_an_existing_code(client: TestClient, headers: dict) -> None:
    client.post(URL, json=employee_payload("E001"), headers=headers)
    second = client.post(URL, json=employee_payload("E002"), headers=headers).json()
    assert client.put(f"{URL}{second['id']}", json={"employee_code": "E001"}, headers=headers).status_code == 409
    assert client.put(f"{URL}{second['id']}", json={"employee_code": "E002"}, headers=headers).status_code == 200


def test_delete_employee_removes_profile_and_user(client: TestClient, headers: dict) -> None:
    created = client.post(URL, json=employee_payload("E001", "gone@example.com"), headers=headers).json()
    assert client.delete(f"{URL}{created['id']}", headers=headers).status_code == 204
    assert client.get(f"{URL}{created['id']}", headers=headers).status_code == 404
    assert client.delete(f"{URL}{created['id']}", headers=headers).status_code == 404
    # code and email are free again
    assert client.post(URL, json=employee_payload("E001", "gone@example.com"), headers=headers).status_code == 201


def test_search_by_name_or_code(client: TestClient, headers: dict) -> None:
    for code, first, last in [("S-100", "Meera", "Nair"), ("S-200", "Rohan", "Mehta"), ("X_300", "Zed", None)]:
        payload = employee_payload(code, first_name=first)
        if last:
            payload["last_name"] = last
        assert client.post("/api/v1/employees/", json=payload, headers=headers).status_code == 201

    def found(term: str) -> set[str]:
        r = client.get("/api/v1/employees/", params={"search": term}, headers=headers)
        assert r.status_code == 200, r.text
        return {e["employee_code"] for e in r.json()["items"]}

    assert found("meer") == {"S-100"}              # first name, case-insensitive, contains
    assert found("MEHTA") == {"S-200"}             # last name
    assert found("Rohan Mehta") == {"S-200"}       # full name
    assert found("s-") == {"S-100", "S-200"}       # employee code
    assert found("  s-1  ") == {"S-100"}           # trimmed
    assert found("nobody-here") == set()
    assert found("%") == set()                     # wildcards are literal, not "match everything"
    assert found("_") == {"X_300"}                 # literal underscore only
    assert found("") == {"S-100", "S-200", "X_300"}


def test_search_is_scoped_to_the_organization(client: TestClient, headers: dict) -> None:
    from tests.conftest import make_org, org_headers

    client.post("/api/v1/employees/", json=employee_payload("ISO-1", first_name="Uniquename"), headers=headers)
    other = make_org(client, "other")
    r = client.get("/api/v1/employees/", params={"search": "Uniquename"}, headers=org_headers(other))
    assert r.status_code == 200 and r.json()["total"] == 0
