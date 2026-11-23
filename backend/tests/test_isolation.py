"""Organization data isolation: API level and database-constraint level."""

import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Department, Employee, Organization, User
from tests.conftest import employee_payload, make_org, org_headers


@pytest.fixture
def two_orgs(client: TestClient) -> tuple[dict, dict]:
    return make_org(client, "acme"), make_org(client, "globex")


def test_employee_is_invisible_to_other_organization(client: TestClient, two_orgs: tuple[dict, dict]) -> None:
    acme, globex = (org_headers(o) for o in two_orgs)
    created = client.post("/api/v1/employees/", json=employee_payload("E001"), headers=acme).json()
    url = f"/api/v1/employees/{created['id']}"

    assert client.get(url, headers=acme).status_code == 200
    assert client.get(url, headers=globex).status_code == 404
    assert client.put(url, json={"first_name": "Hacked"}, headers=globex).status_code == 404
    assert client.delete(url, headers=globex).status_code == 404
    assert client.get("/api/v1/employees/", headers=globex).json()["total"] == 0
    # untouched by the other tenant
    assert client.get(url, headers=acme).json()["first_name"] == "Asha"


def test_department_is_invisible_to_other_organization(client: TestClient, two_orgs: tuple[dict, dict]) -> None:
    acme, globex = (org_headers(o) for o in two_orgs)
    dept = client.post("/api/v1/departments/", json={"name": "Secret"}, headers=acme).json()
    url = f"/api/v1/departments/{dept['id']}"
    assert client.get(url, headers=globex).status_code == 404
    assert client.put(url, json={"name": "X"}, headers=globex).status_code == 404
    assert client.delete(url, headers=globex).status_code == 404
    assert client.get("/api/v1/departments/", headers=globex).json()["total"] == 0


def test_cannot_assign_employee_to_other_organizations_department(
    client: TestClient, two_orgs: tuple[dict, dict]
) -> None:
    acme, globex = (org_headers(o) for o in two_orgs)
    foreign_dept = client.post("/api/v1/departments/", json={"name": "Secret"}, headers=acme).json()
    response = client.post(
        "/api/v1/employees/", json=employee_payload(department_id=foreign_dept["id"]), headers=globex
    )
    assert response.status_code == 422
    mine = client.post("/api/v1/employees/", json=employee_payload("E9"), headers=globex).json()
    response = client.put(
        f"/api/v1/employees/{mine['id']}", json={"department_id": foreign_dept["id"]}, headers=globex
    )
    assert response.status_code == 422


def test_same_code_and_email_allowed_in_different_organizations(
    client: TestClient, two_orgs: tuple[dict, dict]
) -> None:
    acme, globex = (org_headers(o) for o in two_orgs)
    payload = employee_payload("E001", "shared@example.com")
    assert client.post("/api/v1/employees/", json=payload, headers=acme).status_code == 201
    assert client.post("/api/v1/employees/", json=payload, headers=globex).status_code == 201
    assert client.post("/api/v1/employees/", json=payload, headers=acme).status_code == 409


def test_filters_never_cross_organizations(client: TestClient, two_orgs: tuple[dict, dict]) -> None:
    acme, globex = (org_headers(o) for o in two_orgs)
    dept = client.post("/api/v1/departments/", json={"name": "Eng"}, headers=acme).json()
    client.post("/api/v1/employees/", json=employee_payload(department_id=dept["id"]), headers=acme)
    result = client.get("/api/v1/employees/", params={"department_id": dept["id"]}, headers=globex).json()
    assert result["total"] == 0


# ---- database-level guarantees (bypass the API on purpose) -----------------------
def _seed(db: Session) -> tuple[Organization, Organization, Department, User]:
    a, b = Organization(name="A", slug=f"a-{uuid.uuid4().hex[:6]}"), Organization(name="B", slug=f"b-{uuid.uuid4().hex[:6]}")
    db.add_all([a, b])
    db.flush()
    dept_a = Department(organization_id=a.id, name="Eng")
    user_a = User(organization_id=a.id, email="u@a.com")
    db.add_all([dept_a, user_a])
    db.flush()
    return a, b, dept_a, user_a


def test_database_rejects_department_from_another_organization(db_session: Session) -> None:
    a, b, dept_a, _ = _seed(db_session)
    user_b = User(organization_id=b.id, email="u@b.com")
    db_session.add(user_b)
    db_session.flush()
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.add(
            Employee(organization_id=b.id, user_id=user_b.id, department_id=dept_a.id,
                     employee_code="X1", first_name="Leak")
        )
        db_session.flush()


def test_database_rejects_user_from_another_organization(db_session: Session) -> None:
    a, b, _, user_a = _seed(db_session)
    with pytest.raises(IntegrityError), db_session.begin_nested():
        db_session.add(
            Employee(organization_id=b.id, user_id=user_a.id, employee_code="X1", first_name="Leak")
        )
        db_session.flush()


def test_database_enforces_unique_constraints(db_session: Session) -> None:
    a, _, _, user_a = _seed(db_session)
    db_session.add(Employee(organization_id=a.id, user_id=user_a.id, employee_code="E1", first_name="One"))
    db_session.flush()
    with pytest.raises(IntegrityError), db_session.begin_nested():  # one profile per user
        db_session.add(Employee(organization_id=a.id, user_id=user_a.id, employee_code="E2", first_name="Two"))
        db_session.flush()
    other = User(organization_id=a.id, email="x@a.com")
    db_session.add(other)
    db_session.flush()
    with pytest.raises(IntegrityError), db_session.begin_nested():  # code unique per organization
        db_session.add(Employee(organization_id=a.id, user_id=other.id, employee_code="E1", first_name="Dup"))
        db_session.flush()
    with pytest.raises(IntegrityError), db_session.begin_nested():  # email unique per organization
        db_session.add(User(organization_id=a.id, email="x@a.com"))
        db_session.flush()
