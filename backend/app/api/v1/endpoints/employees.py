import uuid
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Query, Response, status
from fastapi.responses import StreamingResponse

from app.api.deps import AdminDep, AuthServiceDep, CurrentUserDep, EmployeeCreatorDep, EmployeeCtcDep, EmployeeCtcServiceDep, EmployeeServiceDep, ManagerDep, TeamDirectoryDep, PaginationDep
from app.core.exceptions import ForbiddenError, NotFoundError
from app.models.enums import EmploymentStatus, UserRole
from app.schemas.auth import MessageResponse, SetPasswordRequest
from app.schemas.common import Page
from app.schemas.employee import (
    EmployeeAdminProfileResponse, EmployeeBulkRequest, EmployeeBulkResponse, EmployeeCreate,
    EmployeeDocumentResponse, EmployeeDocumentUpload, EmployeeResponse, EmployeeUpdate,
)
from app.schemas.employee_ctc import EmployeeCtcInputs, EmployeeCtcResponse
from app.services.access_policy import MANAGER_EDITABLE_FIELDS, can_view_employee, manager_department_id

router = APIRouter()


@router.post("/ctc/preview", summary="Preview CTC inputs before an employee profile exists")
def preview_employee_ctc_draft(data: EmployeeCtcInputs, service: EmployeeCtcServiceDep):
    return service.preview_draft(data)


@router.get("/{employee_id}/ctc", response_model=EmployeeCtcResponse | None, summary="Get saved employee CTC setup")
def get_employee_ctc(employee_id: uuid.UUID, _: EmployeeCtcDep, service: EmployeeCtcServiceDep):
    row = service.get(employee_id)
    if row is None:
        return None
    return EmployeeCtcResponse(employee_id=row.employee_id, inputs=row.inputs, calculation=row.calculation, updated_at=row.updated_at)


@router.put("/{employee_id}/ctc", response_model=EmployeeCtcResponse, summary="Save employee CTC inputs and calculation")
def save_employee_ctc(employee_id: uuid.UUID, data: EmployeeCtcInputs, service: EmployeeCtcServiceDep):
    row = service.save(employee_id, data)
    return EmployeeCtcResponse(employee_id=row.employee_id, inputs=row.inputs, calculation=row.calculation, updated_at=row.updated_at)


@router.post("/{employee_id}/ctc/preview", summary="Preview employee CTC calculation")
def preview_employee_ctc(employee_id: uuid.UUID, data: EmployeeCtcInputs, service: EmployeeCtcServiceDep):
    return service.preview(employee_id, data)


@router.post("/", response_model=EmployeeResponse, status_code=status.HTTP_201_CREATED,
             summary="Create an employee (ADMIN)")
def create_employee(data: EmployeeCreate, user: EmployeeCreatorDep, service: EmployeeServiceDep):
    """Creates the profile and its login identity. Send `password` (and optionally
    `role` MANAGER/EMPLOYEE) if the person should be able to log in."""
    if user.role == UserRole.ACCOUNTANT and data.role != UserRole.EMPLOYEE:
        raise ForbiddenError("Accountants may create Employee accounts only")
    return service.create(data)


@router.post("/bulk", response_model=EmployeeBulkResponse, status_code=status.HTTP_200_OK,
             summary="Bulk import employees (ADMIN)")
def bulk_create_employees(data: EmployeeBulkRequest, _: AdminDep, service: EmployeeServiceDep):
    """Creates up to 200 team members in one request, returning per-row outcomes."""
    return service.bulk_create(data)


@router.get("/", response_model=Page[EmployeeResponse], summary="List employees (scoped by role)")
def list_employees(
    user: TeamDirectoryDep,
    service: EmployeeServiceDep,
    pagination: PaginationDep,
    department_id: Annotated[uuid.UUID | None, Query(description="Filter by department")] = None,
    employment_status: Annotated[EmploymentStatus | None, Query(description="Filter by status")] = None,
    search: Annotated[
        str | None, Query(max_length=100, description="Contains-match on employee name or employee code")
    ] = None,
):
    """ADMIN/TEAM_LEAD: organization; MANAGER: own department."""
    if user.role == UserRole.TEAM_LEAD:
        items, total = service.list(
            pagination.offset, pagination.page_size, department_id, employment_status, search,
        )
        return Page.build(list(items), total, pagination.page, pagination.page_size)
    if user.role == UserRole.MANAGER:
        own = manager_department_id(user)
        if own is None:
            return Page.build([], 0, pagination.page, pagination.page_size)
        if department_id is not None and department_id != own:
            raise ForbiddenError("Managers can only list their own department")
        department_id = own
    items, total = service.list(pagination.offset, pagination.page_size, department_id, employment_status, search)
    return Page.build(list(items), total, pagination.page, pagination.page_size)


# NOTE: declared before "/{employee_id}" so that "me" is not parsed as an id.
@router.get("/me", response_model=EmployeeResponse, summary="My own employee profile")
def get_my_profile(user: CurrentUserDep, service: EmployeeServiceDep):
    if user.employee is None:
        raise NotFoundError("This account has no employee profile")
    return service.get(user.employee.id)


@router.get("/{employee_id}/profile", response_model=EmployeeAdminProfileResponse, summary="Get private HR profile details (ADMIN)")
def get_employee_profile(employee_id: uuid.UUID, _: AdminDep, service: EmployeeServiceDep):
    return service.admin_profile(employee_id)


@router.post("/{employee_id}/documents/{document_type}", response_model=EmployeeDocumentResponse,
             status_code=status.HTTP_201_CREATED, summary="Upload an encrypted employee identity document (ADMIN)")
def upload_employee_document(
    employee_id: uuid.UUID,
    document_type: Literal["AADHAR", "PAN"],
    data: EmployeeDocumentUpload,
    _: AdminDep,
    service: EmployeeServiceDep,
):
    return service.upload_document(employee_id, document_type, data)


@router.get("/{employee_id}/documents/{document_id}/download", summary="Download an employee identity document (ADMIN)")
def download_employee_document(employee_id: uuid.UUID, document_id: uuid.UUID, _: AdminDep, service: EmployeeServiceDep):
    document, content = service.download_document(employee_id, document_id)
    filename = quote(document.filename)
    return StreamingResponse(
        iter([content]),
        media_type=document.content_type,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{filename}"},
    )


@router.get("/{employee_id}", response_model=EmployeeResponse, summary="Get an employee")
def get_employee(employee_id: uuid.UUID, user: CurrentUserDep, service: EmployeeServiceDep):
    """ADMIN: any employee of the organization. MANAGER: their department. EMPLOYEE: only themselves.
    Anything else is a plain 404 so record ids cannot be probed."""
    employee = service.get(employee_id)
    if not can_view_employee(user, employee):
        raise NotFoundError("Employee not found")
    return employee


@router.put("/{employee_id}", response_model=EmployeeResponse,
            summary="Update an employee (ADMIN; MANAGER for limited fields)")
def update_employee(employee_id: uuid.UUID, data: EmployeeUpdate, user: ManagerDep, service: EmployeeServiceDep):
    """ADMIN may change everything in the schema. A MANAGER may only change `designation`,
    `phone` and `employment_status` of employees in their own department."""
    if user.role == UserRole.MANAGER:
        if not can_view_employee(user, service.get(employee_id)):
            raise NotFoundError("Employee not found")
        if not data.model_fields_set <= MANAGER_EDITABLE_FIELDS:
            raise ForbiddenError(
                "Managers may only change: " + ", ".join(sorted(MANAGER_EDITABLE_FIELDS))
            )
    return service.update(employee_id, data)


@router.delete("/{employee_id}", status_code=status.HTTP_204_NO_CONTENT,
               summary="Delete an employee and its user identity (ADMIN)")
def delete_employee(employee_id: uuid.UUID, _: AdminDep, service: EmployeeServiceDep) -> Response:
    service.delete(employee_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{employee_id}/set-password", response_model=MessageResponse,
             summary="Set a new password for an employee (ADMIN)")
def set_employee_password(
    employee_id: uuid.UUID,
    data: SetPasswordRequest,
    _: AdminDep,
    service: EmployeeServiceDep,
    auth: AuthServiceDep,
) -> MessageResponse:
    """Admin-initiated reset (there is no e-mail reset yet). The employee's current sessions end
    immediately and any login lockout is cleared. Tell the person the new password privately."""
    employee = service.get(employee_id)  # 404 for other organizations' employees
    auth.admin_set_password(employee.user, data.new_password.get_secret_value())
    return MessageResponse(message="Password updated. All of this person's sessions were ended.")
