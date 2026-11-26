"""Consent-based live screen sharing (control plane). Video itself never passes through this API."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.deps import ScreenShareServiceDep
from app.api.ratelimit import rate_limit_ss_admin, rate_limit_ss_employee
from app.schemas.common import Page
from app.schemas.screen_share import (
    AuditEventOut, CreateAuthorization, CreateShareRequest, Heartbeat, LiveMonitoringStatus, MonitorList, MyPending,
    PublisherToken, RevokeAuthorization, SessionOut, ShareMode, ShareRequestOut, StartDirectView, ViewerToken,
)

router = APIRouter()

# ---- ADMIN / SUPER_ADMIN (whole organization) and MANAGER (own department) ---------------------------


@router.get("/employees", response_model=MonitorList, summary="Employees with their live-sharing state (ADMIN, MANAGER)")
def employees(service: ScreenShareServiceDep):
    return service.list_employees()


@router.post("/requests", response_model=ShareRequestOut, status_code=201, summary="Ask an employee to share their screen",
             dependencies=[Depends(rate_limit_ss_admin)])
def create_request(data: CreateShareRequest, service: ScreenShareServiceDep):
    return service.create_request(data.employee_id)


@router.get("/requests/{request_id}", response_model=ShareRequestOut, summary="Status of a request")
def get_request(request_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.get_request(request_id)


@router.post("/requests/{request_id}/viewer-token", response_model=ViewerToken,
             summary="Short-lived view-only LiveKit token (only after the employee approved)")
def viewer_token(request_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.viewer_token(request_id)


@router.post("/requests/{request_id}/stop", response_model=ShareRequestOut, summary="Cancel the request or stop viewing")
def stop_request(request_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.stop_request(request_id)


@router.get("/audit", response_model=Page[AuditEventOut], summary="Audit log (ADMIN)")
def audit(service: ScreenShareServiceDep, page: Annotated[int, Query(ge=1)] = 1, page_size: Annotated[int, Query(ge=1, le=100)] = 25,
          employee_id: uuid.UUID | None = None):
    items, total = service.audit_log(page, page_size, employee_id)
    return Page.build(items, total, page, page_size)


@router.get("/sessions", response_model=Page[SessionOut], summary="Every live view and request, with reason and authorization (ADMIN)")
def sessions(service: ScreenShareServiceDep, page: Annotated[int, Query(ge=1)] = 1,
             page_size: Annotated[int, Query(ge=1, le=100)] = 25, employee_id: uuid.UUID | None = None,
             mode: ShareMode | None = None):
    items, total = service.sessions(page, page_size, employee_id, mode)
    return Page.build(items, total, page, page_size)


# ---- admin-direct live monitoring (organization authorization + policy v4; no per-request answer) ----------


@router.post("/direct", response_model=ShareRequestOut, status_code=201,
             summary="Start live monitoring directly (needs an authorization in force and a reason)",
             dependencies=[Depends(rate_limit_ss_admin)])
def start_direct(data: StartDirectView, service: ScreenShareServiceDep):
    return service.start_direct(data.employee_id, data.reason)


@router.get("/authorization", response_model=LiveMonitoringStatus, summary="Live-monitoring authorization state (ADMIN, MANAGER)")
def authorization_status(service: ScreenShareServiceDep):
    return service.authorization_status()


@router.post("/authorization/revoke", response_model=LiveMonitoringStatus,
             summary="Revoke my organization's authorization: every direct view ends at once (ADMIN)")
def revoke_authorization(data: RevokeAuthorization, service: ScreenShareServiceDep):
    return service.revoke_authorization(data.reason)


# The platform SUPER_ADMIN records an organization's authorization (with its legal-review reference).
@router.get("/organizations/{organization_id}/authorization", response_model=LiveMonitoringStatus,
            summary="An organization's live-monitoring authorization (SUPER_ADMIN)")
def org_authorization_status(organization_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.authorization_status(organization_id)


@router.post("/organizations/{organization_id}/authorization", response_model=LiveMonitoringStatus, status_code=201,
             summary="Authorize direct live monitoring for an organization and publish the notice (SUPER_ADMIN)")
def authorize(organization_id: uuid.UUID, data: CreateAuthorization, service: ScreenShareServiceDep):
    return service.authorize(data, organization_id)


@router.post("/organizations/{organization_id}/authorization/revoke", response_model=LiveMonitoringStatus,
             summary="Revoke an organization's authorization (SUPER_ADMIN)")
def org_revoke_authorization(organization_id: uuid.UUID, data: RevokeAuthorization, service: ScreenShareServiceDep):
    return service.revoke_authorization(data.reason, organization_id)


# ---- the employee's desktop app ----------------------------------------------------------------------


@router.get("/my/pending", response_model=MyPending, summary="Desktop app: poll for a request (also marks the app online)")
def my_pending(service: ScreenShareServiceDep):
    return service.my_pending()


@router.post("/my/{request_id}/approve", response_model=PublisherToken, summary="Employee approves: returns the publish token",
             dependencies=[Depends(rate_limit_ss_employee)])
def approve(request_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.approve(request_id)


@router.post("/my/{request_id}/direct-token", response_model=PublisherToken,
             summary="Desktop app: publish token for a direct live view (shown with the red indicator)",
             dependencies=[Depends(rate_limit_ss_employee)])
def direct_token(request_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.direct_publisher_token(request_id)


@router.post("/my/{request_id}/reject", response_model=ShareRequestOut, summary="Employee declines",
             dependencies=[Depends(rate_limit_ss_employee)])
def reject(request_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.reject(request_id)


@router.post("/my/{request_id}/started", response_model=ShareRequestOut, summary="Desktop app: the screen is now being published",
             dependencies=[Depends(rate_limit_ss_employee)])
def started(request_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.started(request_id)


@router.post("/my/{request_id}/heartbeat", response_model=Heartbeat, summary="Desktop app: still sharing (every ~15 s)",
             dependencies=[Depends(rate_limit_ss_employee)])
def heartbeat(request_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.heartbeat(request_id)


@router.post("/my/{request_id}/stop", response_model=ShareRequestOut, summary="Employee stops sharing",
             dependencies=[Depends(rate_limit_ss_employee)])
def stop(request_id: uuid.UUID, service: ScreenShareServiceDep):
    return service.stop(request_id)
