import uuid

from typing import Annotated

from fastapi import APIRouter, Query, Response, status

from app.api.deps import AdminDep, DepartmentServiceDep, EmployeeDirectoryDep, ManagerDep, PaginationDep
from app.core.exceptions import NotFoundError
from app.models.enums import UserRole
from app.services.access_policy import manager_department_id
from app.schemas.common import Page
from app.schemas.department import DepartmentCreate, DepartmentResponse, DepartmentUpdate

router = APIRouter()


@router.post("/", response_model=DepartmentResponse, status_code=status.HTTP_201_CREATED,
             summary="Create a department")
def create_department(data: DepartmentCreate, _: AdminDep, service: DepartmentServiceDep):
    return service.create(data)


@router.get("/", response_model=Page[DepartmentResponse], summary="List departments")
def list_departments(
    user: EmployeeDirectoryDep,
    service: DepartmentServiceDep,
    pagination: PaginationDep,
    search: Annotated[
        str | None, Query(max_length=100, description="Contains-match on department name or description")
    ] = None,
):
    """ADMIN: every department of the organization. MANAGER: only their own department."""
    if user.role == UserRole.MANAGER:
        own = manager_department_id(user)
        items = [service.get(own)] if own else []
        return Page.build(items, len(items), pagination.page, pagination.page_size)
    items, total = service.list(pagination.offset, pagination.page_size, search)
    return Page.build(list(items), total, pagination.page, pagination.page_size)


@router.get("/{department_id}", response_model=DepartmentResponse, summary="Get a department")
def get_department(department_id: uuid.UUID, user: EmployeeDirectoryDep, service: DepartmentServiceDep):
    if user.role == UserRole.MANAGER and department_id != manager_department_id(user):
        raise NotFoundError("Department not found")
    return service.get(department_id)


@router.put("/{department_id}", response_model=DepartmentResponse,
            summary="Update a department (only sent fields change)")
def update_department(department_id: uuid.UUID, data: DepartmentUpdate, _: AdminDep, service: DepartmentServiceDep):
    return service.update(department_id, data)


@router.delete("/{department_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete a department (refused while employees are assigned)")
def delete_department(
    department_id: uuid.UUID,
    _: AdminDep,
    service: DepartmentServiceDep,
    unassign_employees: Annotated[
        bool, Query(description="Explicitly confirm that still-assigned employees may be left without a department")
    ] = False,
) -> Response:
    """409 while employees are assigned. Pass `unassign_employees=true` to confirm; employees are never deleted."""
    service.delete(department_id, unassign_employees)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
