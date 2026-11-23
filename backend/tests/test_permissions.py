"""Role permissions and organization isolation, endpoint by endpoint.

Matrix (see README):                         ADMIN  MANAGER             EMPLOYEE
  departments  create/update/delete            yes    no                  no
  departments  list/get                        all    own department      no
  employees    create/delete                   yes    no                  no
  employees    list                            all    own department      no
  employees    get                             all    own department/self self only
  employees    update                          all    3 fields, own dept  no
"""

import uuid

import pytest
from fastapi.testclient import TestClient

from app.models import User
from tests.conftest import bearer, employee_payload, make_org, make_staff, org_headers

DEPTS = "/api/v1/departments/"
EMPS = "/api/v1/employees/"


@pytest.fixture
def world(client: TestClient) -> dict:
    """One organization with two departments, a manager in each, and employees in both."""
    org = make_org(client, "world")
    admin = org_headers(org)
    eng = client.post(DEPTS, json={"name": "Engineering"}, headers=admin).json()
    ops = client.post(DEPTS, json={"name": "Operations"}, headers=admin).json()
    return {
        "org": org,
        "admin": admin,
        "eng": eng,
        "ops": ops,
        "eng_manager": make_staff(client, org, "MANAGER", "M-ENG", eng["id"]),
        "ops_manager": make_staff(client, org, "MANAGER", "M-OPS", ops["id"]),
        "eng_employee": make_staff(client, org, "EMPLOYEE", "E-ENG", eng["id"]),
        "ops_employee": make_staff(client, org, "EMPLOYEE", "E-OPS", ops["id"]),
    }


# ---- ADMIN ------------------------------------------------------------------------------
def test_admin_can_manage_departments_and_employees(client: TestClient, world: dict) -> None:
    admin = world["admin"]
    dept = client.post(DEPTS, json={"name": "Finance"}, headers=admin)
    assert dept.status_code == 201
    assert client.put(f"{DEPTS}{dept.json()['id']}", json={"description": "x"}, headers=admin).status_code == 200
    created = client.post(EMPS, json=employee_payload("NEW1"), headers=admin)
    assert created.status_code == 201
    assert client.put(f"{EMPS}{created.json()['id']}", json={"designation": "Lead", "first_name": "Zed"}, headers=admin).status_code == 200
    assert client.delete(f"{EMPS}{created.json()['id']}", headers=admin).status_code == 204
    assert client.delete(f"{DEPTS}{dept.json()['id']}", headers=admin).status_code == 204
    assert client.get(EMPS, headers=admin).json()["total"] == 4  # the four staff members of the fixture


def test_admin_sees_the_organization_but_only_their_own(client: TestClient, world: dict) -> None:
    other = make_org(client, "elsewhere")
    mine = client.get(f"/api/v1/organizations/{world['org']['id']}", headers=world["admin"])
    assert mine.status_code == 200
    assert client.get(f"/api/v1/organizations/{other['id']}", headers=world["admin"]).status_code == 404


# ---- MANAGER ----------------------------------------------------------------------------
def test_manager_lists_only_their_own_department(client: TestClient, world: dict) -> None:
    response = client.get(EMPS, headers=world["eng_manager"]["headers"])
    assert response.status_code == 200
    codes = {e["employee_code"] for e in response.json()["items"]}
    assert codes == {"M-ENG", "E-ENG"}
    assert response.json()["total"] == 2


def test_manager_cannot_list_another_department_via_filter(client: TestClient, world: dict) -> None:
    mine = client.get(EMPS, params={"department_id": world["eng"]["id"]}, headers=world["eng_manager"]["headers"])
    assert mine.status_code == 200
    other = client.get(EMPS, params={"department_id": world["ops"]["id"]}, headers=world["eng_manager"]["headers"])
    assert other.status_code == 403


def test_manager_can_view_own_department_employee_but_not_others(client: TestClient, world: dict) -> None:
    manager = world["eng_manager"]["headers"]
    assert client.get(f"{EMPS}{world['eng_employee']['id']}", headers=manager).status_code == 200
    hidden = client.get(f"{EMPS}{world['ops_employee']['id']}", headers=manager)
    assert hidden.status_code == 404  # looks exactly like a record that does not exist


def test_manager_may_update_limited_fields_in_own_department(client: TestClient, world: dict) -> None:
    manager = world["eng_manager"]["headers"]
    url = f"{EMPS}{world['eng_employee']['id']}"
    ok = client.put(url, json={"designation": "Senior", "employment_status": "ON_LEAVE", "phone": "+91 99999 00000"}, headers=manager)
    assert ok.status_code == 200 and ok.json()["employment_status"] == "ON_LEAVE"
    for forbidden in ({"employee_code": "HACK"}, {"first_name": "X"}, {"department_id": world["ops"]["id"]}, {"date_of_joining": "2020-01-01"}):
        assert client.put(url, json=forbidden, headers=manager).status_code == 403, forbidden
    assert client.put(f"{EMPS}{world['ops_employee']['id']}", json={"designation": "x"}, headers=manager).status_code == 404


def test_manager_cannot_manage_structure(client: TestClient, world: dict) -> None:
    manager = world["eng_manager"]["headers"]
    assert client.post(EMPS, json=employee_payload("Z1"), headers=manager).status_code == 403
    assert client.delete(f"{EMPS}{world['eng_employee']['id']}", headers=manager).status_code == 403
    assert client.post(DEPTS, json={"name": "Hack"}, headers=manager).status_code == 403
    assert client.put(f"{DEPTS}{world['eng']['id']}", json={"name": "Hack"}, headers=manager).status_code == 403
    assert client.delete(f"{DEPTS}{world['eng']['id']}", headers=manager).status_code == 403
    assert client.get("/api/v1/organizations/", headers=manager).status_code == 403
    assert client.get(f"/api/v1/organizations/{world['org']['id']}", headers=manager).status_code == 403


def test_manager_sees_only_their_own_department_record(client: TestClient, world: dict) -> None:
    manager = world["eng_manager"]["headers"]
    listing = client.get(DEPTS, headers=manager).json()
    assert [d["name"] for d in listing["items"]] == ["Engineering"]
    assert client.get(f"{DEPTS}{world['eng']['id']}", headers=manager).status_code == 200
    assert client.get(f"{DEPTS}{world['ops']['id']}", headers=manager).status_code == 404


def test_manager_without_a_department_sees_nothing(client: TestClient, world: dict) -> None:
    lone = make_staff(client, world["org"], "MANAGER", "M-NONE")
    assert client.get(EMPS, headers=lone["headers"]).json()["total"] == 0
    assert client.get(DEPTS, headers=lone["headers"]).json()["total"] == 0
    assert client.get(f"{EMPS}{world['eng_employee']['id']}", headers=lone["headers"]).status_code == 404
    assert client.get(f"{EMPS}{lone['id']}", headers=lone["headers"]).status_code == 200  # their own profile


# ---- EMPLOYEE ---------------------------------------------------------------------------
def test_employee_sees_only_their_own_profile(client: TestClient, world: dict) -> None:
    me = world["eng_employee"]
    mine = client.get(f"{EMPS}me", headers=me["headers"])
    assert mine.status_code == 200 and mine.json()["id"] == me["id"]
    assert client.get(f"{EMPS}{me['id']}", headers=me["headers"]).status_code == 200
    # a colleague in the same department, and someone in another one: both hidden
    assert client.get(f"{EMPS}{world['eng_manager']['id']}", headers=me["headers"]).status_code == 404
    assert client.get(f"{EMPS}{world['ops_employee']['id']}", headers=me["headers"]).status_code == 404


def test_employee_cannot_list_create_change_or_delete(client: TestClient, world: dict) -> None:
    me = world["eng_employee"]["headers"]
    assert client.get(EMPS, headers=me).status_code == 403
    assert client.post(EMPS, json=employee_payload("Z2"), headers=me).status_code == 403
    own = f"{EMPS}{world['eng_employee']['id']}"
    assert client.put(own, json={"designation": "CEO"}, headers=me).status_code == 403
    assert client.delete(own, headers=me).status_code == 403
    assert client.get(DEPTS, headers=me).status_code == 403
    assert client.post(DEPTS, json={"name": "Hack"}, headers=me).status_code == 403
    assert client.get("/api/v1/organizations/", headers=me).status_code == 403
    assert client.get(f"/api/v1/organizations/{world['org']['id']}", headers=me).status_code == 403


def test_every_role_can_read_its_own_account(client: TestClient, world: dict) -> None:
    for key, role in (("eng_manager", "MANAGER"), ("eng_employee", "EMPLOYEE")):
        me = client.get("/api/v1/auth/me", headers=world[key]["headers"]).json()
        assert me["role"] == role
        assert me["employee_id"] == world[key]["id"]
        assert me["department_id"] == world["eng"]["id"]
    # Organization settings: managers may read, plain employees have no access.
    assert client.get("/api/v1/organizations/me", headers=world["eng_manager"]["headers"]).status_code == 200
    assert client.get("/api/v1/organizations/me", headers=world["eng_employee"]["headers"]).status_code == 403


# ---- privilege escalation ------------------------------------------------------------------
@pytest.mark.parametrize("role", ["ADMIN", "SUPER_ADMIN", "admin", "ROOT"])
def test_admin_cannot_create_privileged_or_unknown_roles(client: TestClient, world: dict, role: str) -> None:
    payload = employee_payload("ESC1", role=role, password="Tr!ckora-Test-Pass-42")
    assert client.post(EMPS, json=payload, headers=world["admin"]).status_code == 422


def test_roles_cannot_be_changed_through_the_api(client: TestClient, world: dict) -> None:
    url = f"{EMPS}{world['eng_employee']['id']}"
    for body in ({"role": "ADMIN"}, {"user": {"role": "ADMIN"}}, {"is_active": True}):
        assert client.put(url, json=body, headers=world["admin"]).status_code == 422
        assert client.put(url, json=body, headers=world["eng_manager"]["headers"]).status_code == 422


def test_role_changes_in_the_database_apply_to_the_next_request(client: TestClient, world: dict, db_session) -> None:
    admin_user = db_session.get(User, uuid.UUID(world["org"]["admin"]["id"]))
    assert client.post(DEPTS, json={"name": "Before"}, headers=world["admin"]).status_code == 201
    admin_user.role = "EMPLOYEE"  # demoted after the token was issued
    db_session.flush()
    assert client.post(DEPTS, json={"name": "After"}, headers=world["admin"]).status_code == 403


def test_weak_password_is_rejected_when_creating_staff(client: TestClient, world: dict) -> None:
    payload = employee_payload("WEAK1", password="password")
    assert client.post(EMPS, json=payload, headers=world["admin"]).status_code == 422


def test_staff_password_is_stored_hashed(client: TestClient, world: dict, db_session) -> None:
    user = db_session.get(User, uuid.UUID(world["eng_employee"]["user_id"]))
    assert user.password_hash.startswith("$argon2id$")


# ---- cross-organization isolation (guessed ids, forged inputs) ----------------------------
def test_other_organizations_records_are_invisible(client: TestClient, world: dict) -> None:
    rival = make_org(client, "rival")
    rival_headers = org_headers(rival)
    rival_dept = client.post(DEPTS, json={"name": "Secret"}, headers=rival_headers).json()
    rival_emp = client.post(EMPS, json=employee_payload("R1", department_id=rival_dept["id"]), headers=rival_headers).json()

    for headers in (world["admin"], world["eng_manager"]["headers"], world["eng_employee"]["headers"]):
        assert client.get(f"{EMPS}{rival_emp['id']}", headers=headers).status_code in (404,)
    admin = world["admin"]
    assert client.get(f"{DEPTS}{rival_dept['id']}", headers=admin).status_code == 404
    assert client.put(f"{DEPTS}{rival_dept['id']}", json={"name": "Pwned"}, headers=admin).status_code == 404
    assert client.delete(f"{DEPTS}{rival_dept['id']}", headers=admin).status_code == 404
    assert client.put(f"{EMPS}{rival_emp['id']}", json={"designation": "Pwned"}, headers=admin).status_code == 404
    assert client.delete(f"{EMPS}{rival_emp['id']}", headers=admin).status_code == 404

    # nothing changed on the rival's side
    assert client.get(f"{DEPTS}{rival_dept['id']}", headers=rival_headers).json()["name"] == "Secret"
    assert client.get(f"{EMPS}{rival_emp['id']}", headers=rival_headers).json()["designation"] is None

    # listings never include the rival's rows
    listed = {e["id"] for e in client.get(EMPS, headers=admin).json()["items"]}
    assert rival_emp["id"] not in listed
    # a department of another organization cannot be assigned
    bad = client.post(EMPS, json=employee_payload("X9", department_id=rival_dept["id"]), headers=admin)
    assert bad.status_code == 422


def test_client_supplied_organization_ids_are_ignored_or_refused(client: TestClient, world: dict) -> None:
    rival = make_org(client, "rival2")
    admin = world["admin"]
    # in the body: unknown field -> 422
    body = employee_payload("SPOOF", organization_id=rival["id"])
    assert client.post(EMPS, json=body, headers=admin).status_code == 422
    assert client.post(DEPTS, json={"name": "Spoof", "organization_id": rival["id"]}, headers=admin).status_code == 422
    # in the query string / legacy header: no effect, the caller's own organization is used
    own = client.get(EMPS, params={"organization_id": rival["id"]}, headers=admin).json()
    assert {e["organization_id"] for e in own["items"]} == {world["org"]["id"]}
    legacy = {**admin, "X-Organization-ID": rival["id"]}
    seen = client.get(DEPTS, headers=legacy).json()
    assert {d["organization_id"] for d in seen["items"]} == {world["org"]["id"]}


def test_created_records_always_belong_to_the_callers_organization(client: TestClient, world: dict) -> None:
    created = client.post(EMPS, json=employee_payload("OWN1"), headers=world["admin"]).json()
    assert created["organization_id"] == world["org"]["id"]
    assert created["user"]["organization_id"] == world["org"]["id"]


def test_unauthenticated_requests_are_rejected_everywhere(client: TestClient, world: dict) -> None:
    some_id = uuid.uuid4()
    for method, url in [
        ("get", DEPTS), ("post", DEPTS), ("get", f"{DEPTS}{some_id}"), ("put", f"{DEPTS}{some_id}"), ("delete", f"{DEPTS}{some_id}"),
        ("get", EMPS), ("post", EMPS), ("get", f"{EMPS}me"), ("get", f"{EMPS}{some_id}"), ("put", f"{EMPS}{some_id}"), ("delete", f"{EMPS}{some_id}"),
        ("get", "/api/v1/organizations/"), ("get", "/api/v1/organizations/me"), ("put", "/api/v1/organizations/me"), ("get", f"/api/v1/organizations/{some_id}"),
        ("get", "/api/v1/auth/me"), ("post", "/api/v1/auth/logout"),
    ]:
        response = client.request(method, url, json={} if method in ("post", "put") else None)
        assert response.status_code == 401, (method, url, response.status_code)


def test_health_and_auth_entrypoints_stay_public(client: TestClient) -> None:
    assert client.get("/api/v1/health").status_code == 200
    assert client.post("/api/v1/auth/login", json={}).status_code == 422  # reachable, just invalid
    assert client.post("/api/v1/auth/register", json={}).status_code == 422
    assert bearer("x")  # helper sanity
