import uuid

from fastapi import APIRouter, Response, status

from app.api.deps import AdminDep, AdminUserServiceDep, AuthServiceDep
from app.schemas.admin_user import AdminCreate, AdminResponse, AdminUpdate
from app.schemas.auth import MessageResponse, SetPasswordRequest

router = APIRouter()


@router.get("/", response_model=list[AdminResponse], summary="List organization admins (ADMIN)")
def list_admins(_: AdminDep, service: AdminUserServiceDep):
    return service.list()


@router.post("/", response_model=AdminResponse, status_code=status.HTTP_201_CREATED, summary="Create an organization admin (ADMIN)")
def create_admin(data: AdminCreate, _: AdminDep, service: AdminUserServiceDep):
    return service.create(data)


@router.patch("/{user_id}", response_model=AdminResponse, summary="Update an organization admin (ADMIN)")
def update_admin(user_id: uuid.UUID, data: AdminUpdate, _: AdminDep, service: AdminUserServiceDep):
    return service.update(user_id, data)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete an organization admin (ADMIN)")
def delete_admin(user_id: uuid.UUID, _: AdminDep, service: AdminUserServiceDep) -> Response:
    service.delete(user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{user_id}/set-password", response_model=MessageResponse, summary="Set a new password for an organization admin (ADMIN)")
def set_admin_password(
    user_id: uuid.UUID,
    data: SetPasswordRequest,
    _: AdminDep,
    service: AdminUserServiceDep,
    auth: AuthServiceDep,
) -> MessageResponse:
    target = service.get_for_password_reset(user_id)
    auth.admin_set_password(target, data.new_password.get_secret_value())
    return MessageResponse(message="Password updated. All of this admin's sessions were ended.")
