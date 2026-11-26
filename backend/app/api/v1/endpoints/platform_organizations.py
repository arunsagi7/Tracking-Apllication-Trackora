"""Platform SUPER_ADMIN organization management endpoints."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status

from app.api.deps import DbDep, SuperAdminDep
from app.schemas.platform_organization import (
    PlatformOrganizationCreate,
    PlatformOrganizationCreateResponse,
    PlatformOrganizationDetail,
    PlatformOrganizationItem,
    PlatformOrganizationListResponse,
    PlatformOrganizationStatusUpdate,
    PlatformOrganizationUpdate,
    PlatformOverviewResponse,
)
from app.services.platform_organization_service import PlatformOrganizationService

router = APIRouter()


def get_platform_service(db: DbDep) -> PlatformOrganizationService:
    return PlatformOrganizationService(db)


PlatformServiceDep = Annotated[PlatformOrganizationService, Depends(get_platform_service)]


@router.get(
    "/overview",
    response_model=PlatformOverviewResponse,
    summary="Platform dashboard: counts across all organizations (SUPER_ADMIN only)",
)
def platform_overview(user: SuperAdminDep, service: PlatformServiceDep):
    return service.overview(exclude_organization_id=user.organization_id)


@router.get(
    "/organizations",
    response_model=PlatformOrganizationListResponse,
    summary="List all organizations with metrics (SUPER_ADMIN only)",
)
def list_organizations(
    _: SuperAdminDep,
    service: PlatformServiceDep,
    search: Annotated[str | None, Query(description="Search by name, slug or email")] = None,
    status: Annotated[str | None, Query(description="Filter by ACTIVE, SUSPENDED, PENDING")] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
):
    return service.list_organizations(search=search, status=status, page=page, page_size=page_size)


@router.post(
    "/organizations",
    response_model=PlatformOrganizationCreateResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new organization and initial administrator (SUPER_ADMIN only)",
)
def create_organization(
    data: PlatformOrganizationCreate,
    _: SuperAdminDep,
    service: PlatformServiceDep,
):
    return service.create_organization(data)


@router.get(
    "/organizations/{organization_id}",
    response_model=PlatformOrganizationDetail,
    summary="Get organization details (SUPER_ADMIN only)",
)
def get_organization(
    organization_id: uuid.UUID,
    _: SuperAdminDep,
    service: PlatformServiceDep,
):
    return service.get_organization(organization_id)


@router.patch(
    "/organizations/{organization_id}",
    response_model=PlatformOrganizationItem,
    summary="Update organization details (SUPER_ADMIN only)",
)
def update_organization(
    organization_id: uuid.UUID,
    data: PlatformOrganizationUpdate,
    _: SuperAdminDep,
    service: PlatformServiceDep,
):
    return service.update_organization(organization_id, data)


@router.patch(
    "/organizations/{organization_id}/status",
    response_model=PlatformOrganizationItem,
    summary="Activate or suspend an organization (SUPER_ADMIN only)",
)
def update_organization_status(
    organization_id: uuid.UUID,
    data: PlatformOrganizationStatusUpdate,
    _: SuperAdminDep,
    service: PlatformServiceDep,
):
    return service.update_organization_status(organization_id, data)
