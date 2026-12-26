import uuid
from fastapi import APIRouter, Response, status

from app.api.deps import AdminDep, EmployeeDirectoryDep, OrganizationStructureServiceDep
from app.schemas.organization_structure import (
    OrganizationStructureCategory,
    OrganizationStructureOptionCreate,
    OrganizationStructureOptionResponse,
    OrganizationStructureOptionUpdate,
)

router = APIRouter()


@router.get("/{category}", response_model=list[OrganizationStructureOptionResponse])
def list_options(category: OrganizationStructureCategory, _: EmployeeDirectoryDep, service: OrganizationStructureServiceDep):
    return service.list(category)


@router.post("/{category}", response_model=OrganizationStructureOptionResponse, status_code=status.HTTP_201_CREATED)
def create_option(category: OrganizationStructureCategory, data: OrganizationStructureOptionCreate, _: AdminDep, service: OrganizationStructureServiceDep):
    return service.create(category, data)


@router.put("/{category}/{option_id}", response_model=OrganizationStructureOptionResponse)
def update_option(category: OrganizationStructureCategory, option_id: uuid.UUID, data: OrganizationStructureOptionUpdate, _: AdminDep, service: OrganizationStructureServiceDep):
    return service.update(category, option_id, data)


@router.delete("/{category}/{option_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_option(category: OrganizationStructureCategory, option_id: uuid.UUID, _: AdminDep, service: OrganizationStructureServiceDep):
    service.delete(category, option_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
