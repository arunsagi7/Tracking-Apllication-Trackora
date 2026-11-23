import uuid

from fastapi import APIRouter

from app.api.deps import AdminDep, ManagerDep, OrganizationServiceDep, PaginationDep, SuperAdminDep
from app.core.exceptions import NotFoundError
from app.models.enums import UserRole
from app.schemas.common import Page
from app.schemas.organization import OrganizationResponse, OrganizationUpdate

router = APIRouter()
# Organizations are created only by POST /auth/register (a new organization always comes with its ADMIN).


@router.get("/me", response_model=OrganizationResponse, summary="My organization (ADMIN, MANAGER)")
def get_my_organization(user: ManagerDep):
    """Plain EMPLOYEE accounts have no access to organization settings."""
    return user.organization


@router.put("/me", response_model=OrganizationResponse, summary="Update my organization (ADMIN)")
def update_my_organization(data: OrganizationUpdate, user: AdminDep, service: OrganizationServiceDep):
    """Changes name, email and phone only. The organization is always the caller's own: it comes from
    the authenticated user, so there is no id in the request that could point at another tenant."""
    return service.update(user.organization_id, data)


@router.get("/", response_model=Page[OrganizationResponse], summary="List ALL organizations (SUPER_ADMIN only)")
def list_organizations(_: SuperAdminDep, service: OrganizationServiceDep, pagination: PaginationDep):
    items, total = service.list(pagination.offset, pagination.page_size)
    return Page.build(list(items), total, pagination.page, pagination.page_size)


@router.get("/{organization_id}", response_model=OrganizationResponse, summary="Get an organization")
def get_organization(organization_id: uuid.UUID, user: AdminDep, service: OrganizationServiceDep):
    """SUPER_ADMIN: any organization. ADMIN: only their own - any other id is a plain 404."""
    if user.role != UserRole.SUPER_ADMIN and organization_id != user.organization_id:
        raise NotFoundError("Organization not found")
    return service.get(organization_id)
