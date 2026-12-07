import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.deps import ActivityServiceDep, CurrentUserDep, ManagerDep
from app.api.ratelimit import rate_limit_activity
from app.schemas.activity import (
    AcceptPolicyRequest,
    AppIconResult,
    AppIconUpload,
    KnownAppIcons,
    ActivityReport,
    AppUsageSummary,
    IdleSummary,
    MyActivitySummary,
    PolicyResponse,
    ReclassifyIdleRequest,
    ReclassifyResult,
    Timeline,
    TrackingStatus,
    UploadRequest,
    UploadResult,
    WebsiteUsageSummary,
)

router = APIRouter()
policy_router = APIRouter()

DateFrom = Annotated[date | None, Query(description="First day (organization time zone). Default: today")]
DateTo = Annotated[date | None, Query(description="Last day (organization time zone). Default: today")]

# ---- Monitoring policy (the employee reads and accepts it before anything is recorded) -------------


@policy_router.get("/policy", response_model=PolicyResponse, summary="The current monitoring policy and whether I accepted it")
def get_policy(service: ActivityServiceDep):
    return service.policy()


@policy_router.post("/policy/accept", response_model=PolicyResponse, summary="Accept the current monitoring policy")
def accept_policy(data: AcceptPolicyRequest, service: ActivityServiceDep):
    return service.accept_policy(data.version)


# ---- Employee (desktop app) --------------------------------------------------------------------


@router.get("/tracking-status", response_model=TrackingStatus, summary="May the desktop app record right now?")
def tracking_status(service: ActivityServiceDep):
    return service.tracking_status()


@router.post("/events", response_model=UploadResult, summary="Upload a batch of activity events (idempotent)",
             dependencies=[Depends(rate_limit_activity)])
def upload_events(data: UploadRequest, service: ActivityServiceDep):
    return service.upload(data)


@router.get("/app-icons/known", response_model=KnownAppIcons, summary="Applications whose icon the server already has")
def known_app_icons(service: ActivityServiceDep):
    return service.known_icons()


@router.post("/app-icons", response_model=AppIconResult, summary="Upload application icons and product names (first upload wins)")
def upload_app_icons(data: AppIconUpload, service: ActivityServiceDep):
    return service.upload_icons(data)


# ---- Reading: static paths only, so nothing here shadows another route -------------------------------


@router.get("/timeline", response_model=Timeline, summary="Activity timeline of one day (own, or an employee for ADMIN/MANAGER)")
def timeline(service: ActivityServiceDep, _: CurrentUserDep, employee_id: uuid.UUID | None = None, day: date | None = None):
    return service.timeline(employee_id, day)


@router.get("/my-summary", response_model=MyActivitySummary,
            summary="My own active/idle totals, daily series and app usage over a date range")
def my_summary(service: ActivityServiceDep, _: CurrentUserDep, date_from: DateFrom = None, date_to: DateTo = None):
    return service.my_summary(date_from, date_to)


@router.post("/idle/reclassify", response_model=ReclassifyResult,
             summary="Mark one of my own idle segments as work (recorded in the audit)")
def reclassify_idle(data: ReclassifyIdleRequest, service: ActivityServiceDep, _: CurrentUserDep):
    return service.reclassify_idle(data.client_event_id, data.reason)


@router.get("/apps", response_model=AppUsageSummary, summary="Application usage totals (ADMIN, MANAGER)")
def apps(service: ActivityServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
         department_id: uuid.UUID | None = None, employee_id: uuid.UUID | None = None):
    return service.app_summary(date_from, date_to, department_id, employee_id)


@router.get("/websites", response_model=WebsiteUsageSummary,
            summary="Time on each website domain in browsers (ADMIN, MANAGER)")
def websites(service: ActivityServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
             department_id: uuid.UUID | None = None, employee_id: uuid.UUID | None = None):
    return service.website_summary(date_from, date_to, department_id, employee_id)


@router.get("/idle", response_model=IdleSummary, summary="Idle and active time per employee (ADMIN, MANAGER)")
def idle(service: ActivityServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
         department_id: uuid.UUID | None = None, employee_id: uuid.UUID | None = None):
    return service.idle_summary(date_from, date_to, department_id, employee_id)


@router.get("/report", response_model=ActivityReport, summary="Activity report per employee and day (ADMIN, MANAGER)")
def report(service: ActivityServiceDep, _: ManagerDep, date_from: DateFrom = None, date_to: DateTo = None,
           department_id: uuid.UUID | None = None, employee_id: uuid.UUID | None = None):
    return service.report(date_from, date_to, department_id, employee_id)
