import uuid

from fastapi.testclient import TestClient

from tests.conftest import employee_payload, make_org, org_headers

URL = "/api/v1/departments/"


def test_create_department(client: TestClient, org: dict, headers: dict) -> None:
    response = client.post(URL, json={"name": "Engineering", "description": "Builds things"}, headers=headers)
    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Engineering"
    assert body["organization_id"] == org["id"]


def test_department_endpoints_require_a_token(client: TestClient) -> None:
    assert client.post(URL, json={"name": "X"}).status_code == 401
    assert client.get(URL).status_code == 401
    # the old development header is gone and grants nothing
    assert client.get(URL, headers={"X-Organization-ID": str(uuid.uuid4())}).status_code == 401


def test_duplicate_department_name_in_same_org(client: TestClient, headers: dict) -> None:
    client.post(URL, json={"name": "Sales"}, headers=headers)
    response = client.post(URL, json={"name": "Sales"}, headers=headers)
    assert response.status_code == 409


def test_same_department_name_allowed_in_other_org(client: TestClient, headers: dict) -> None:
    client.post(URL, json={"name": "Sales"}, headers=headers)
    other = make_org(client, "globex")
    assert client.post(URL, json={"name": "Sales"}, headers=org_headers(other)).status_code == 201


def test_list_get_update_delete_department(client: TestClient, headers: dict) -> None:
    for name in ("C", "A", "B"):
        client.post(URL, json={"name": name}, headers=headers)
    page = client.get(URL, params={"page": 1, "page_size": 2}, headers=headers).json()
    assert [d["name"] for d in page["items"]] == ["A", "B"]
    assert page["total"] == 3 and page["pages"] == 2
    dept_id = page["items"][0]["id"]

    assert client.get(f"{URL}{dept_id}", headers=headers).json()["name"] == "A"
    updated = client.put(f"{URL}{dept_id}", json={"description": "first"}, headers=headers).json()
    assert updated["name"] == "A" and updated["description"] == "first"
    assert client.put(f"{URL}{dept_id}", json={"name": "B"}, headers=headers).status_code == 409
    assert client.put(f"{URL}{dept_id}", json={"name": None}, headers=headers).status_code == 422

    assert client.delete(f"{URL}{dept_id}", headers=headers).status_code == 204
    assert client.get(f"{URL}{dept_id}", headers=headers).status_code == 404


def test_delete_is_refused_while_employees_are_assigned(client: TestClient, headers: dict) -> None:
    dept = client.post(URL, json={"name": "Ops"}, headers=headers).json()
    emp = client.post("/api/v1/employees/", json=employee_payload(department_id=dept["id"]), headers=headers).json()
    assert emp["department"]["name"] == "Ops"

    refused = client.delete(f"{URL}{dept['id']}", headers=headers)
    assert refused.status_code == 409
    assert "1 employee is still assigned" in refused.json()["error"]["message"]
    # nothing changed: department and assignment are intact
    assert client.get(f"{URL}{dept['id']}", headers=headers).status_code == 200
    assert client.get(f"/api/v1/employees/{emp['id']}", headers=headers).json()["department_id"] == dept["id"]


def test_explicit_confirmation_unassigns_but_never_deletes_employees(client: TestClient, headers: dict) -> None:
    dept = client.post(URL, json={"name": "Ops"}, headers=headers).json()
    emp = client.post("/api/v1/employees/", json=employee_payload(department_id=dept["id"]), headers=headers).json()
    assert client.delete(f"{URL}{dept['id']}", params={"unassign_employees": "true"}, headers=headers).status_code == 204
    after = client.get(f"/api/v1/employees/{emp['id']}", headers=headers)
    assert after.status_code == 200  # the employee still exists
    assert after.json()["department_id"] is None and after.json()["department"] is None


def test_empty_department_deletes_without_confirmation(client: TestClient, headers: dict) -> None:
    dept = client.post(URL, json={"name": "Empty"}, headers=headers).json()
    assert dept["employee_count"] == 0
    assert client.delete(f"{URL}{dept['id']}", headers=headers).status_code == 204


def test_employee_count_in_list_get_create_and_update(client: TestClient, headers: dict) -> None:
    a = client.post(URL, json={"name": "A"}, headers=headers).json()
    b = client.post(URL, json={"name": "B"}, headers=headers).json()
    assert a["employee_count"] == 0
    for code in ("C1", "C2", "C3"):
        client.post("/api/v1/employees/", json=employee_payload(code, department_id=a["id"]), headers=headers)
    client.post("/api/v1/employees/", json=employee_payload("C4", department_id=b["id"]), headers=headers)
    client.post("/api/v1/employees/", json=employee_payload("C5"), headers=headers)  # no department

    counts = {d["name"]: d["employee_count"] for d in client.get(URL, headers=headers).json()["items"]}
    assert counts == {"A": 3, "B": 1}
    assert client.get(f"{URL}{a['id']}", headers=headers).json()["employee_count"] == 3
    assert client.put(f"{URL}{a['id']}", json={"description": "x"}, headers=headers).json()["employee_count"] == 3


def test_duplicate_names_are_rejected_case_insensitively(client: TestClient, headers: dict) -> None:
    first = client.post(URL, json={"name": "Design"}, headers=headers).json()
    assert client.post(URL, json={"name": "design"}, headers=headers).status_code == 409
    assert client.post(URL, json={"name": "  DESIGN  "}, headers=headers).status_code == 409
    other = client.post(URL, json={"name": "Support"}, headers=headers).json()
    assert client.put(f"{URL}{other['id']}", json={"name": "dEsIgN"}, headers=headers).status_code == 409
    # renaming a department to a different casing of ITS OWN name is fine
    assert client.put(f"{URL}{first['id']}", json={"name": "DESIGN"}, headers=headers).status_code == 200


def test_duplicate_names_are_allowed_in_different_organizations(client: TestClient, headers: dict) -> None:
    from tests.conftest import make_org, org_headers

    client.post(URL, json={"name": "Design"}, headers=headers)
    other = make_org(client, "dup")
    assert client.post(URL, json={"name": "Design"}, headers=org_headers(other)).status_code == 201


def test_search_by_name_or_description(client: TestClient, headers: dict) -> None:
    client.post(URL, json={"name": "Engineering", "description": "Builds the product"}, headers=headers)
    client.post(URL, json={"name": "Support", "description": "Helps customers"}, headers=headers)
    client.post(URL, json={"name": "R_D", "description": None}, headers=headers)

    def names(term: str) -> set[str]:
        r = client.get(URL, params={"search": term}, headers=headers)
        assert r.status_code == 200
        return {d["name"] for d in r.json()["items"]}

    assert names("engin") == {"Engineering"}
    assert names("CUSTOMERS") == {"Support"}      # description, case-insensitive
    assert names("%") == set()                    # wildcard is literal
    assert names("_") == {"R_D"}
    assert names("") == {"Engineering", "Support", "R_D"}


def test_department_counts_and_search_never_cross_organizations(client: TestClient, headers: dict) -> None:
    from tests.conftest import make_org, org_headers

    dept = client.post(URL, json={"name": "Secret"}, headers=headers).json()
    client.post("/api/v1/employees/", json=employee_payload(department_id=dept["id"]), headers=headers)
    other = make_org(client, "iso")
    h2 = org_headers(other)
    assert client.get(URL, params={"search": "Secret"}, headers=h2).json()["total"] == 0
    assert client.get(f"{URL}{dept['id']}", headers=h2).status_code == 404
    assert client.delete(f"{URL}{dept['id']}", params={"unassign_employees": "true"}, headers=h2).status_code == 404
    assert client.get(f"{URL}{dept['id']}", headers=headers).json()["employee_count"] == 1
