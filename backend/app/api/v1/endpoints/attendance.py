import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query

from app.api.deps import AdminDep, AttendanceServiceDep, ManagerDep, PaginationDep
from app.models.enums import AttendanceStatus
from app.schemas.attendance import (
    AttendanceDetail,
    AttendanceRecord,
    AttendanceSummary,
    MyStatus,
    SessionWithDate,
    SettingsResponse,
    SettingsUpdate,
)
from app.schemas.common import Page

router = APIRouter()

DateFrom = Annotated[date | None, Query(description="First day (organization time zone). Default: 30 days ago")]
DateTo = Annotated[date | None, Query(description="Last day (organization time zone). Default: today")]

# ---- Employee: own attendance. The employee is ALWAYS the caller; the time is ALWAYS the server's.


@router.post("/clock-in", response_model=MyStatus, summary="Clock in (starts a work session)")
def clock_in(service: AttendanceServiceDep):
    return service.clock_in()


@router.post("/clock-out", response_model=MyStatus, summary="Clock out (ends the work session)")
def clock_out(service: AttendanceServiceDep):
    return service.clock_out()


@router.post("/break-start", response_model=MyStatus, summary="Start a break")
def break_start(service: AttendanceServiceDep):
    return service.break_start()


@router.post("/break-end", response_model=MyStatus, summary="End the current break")
def break_end(service: AttendanceServiceDep):
    return service.break_end()


@router.get("/my-status", response_model=MyStatus, summary="Where am I right now? (server is the source of truth)")
def my_status(service: AttendanceServiceDep):
    return service.my_status()


@router.post("/heartbeat", response_model=MyStatus,
             summary="Desktop app: 'still on' ping while clocked in (keeps automatic offline clock-out from firing)")
def heartbeat(service: AttendanceServiceDep):
    return service.heartbeat()


@router.get("/my-attendance", response_model=Page[AttendanceRecord], summary="My daily attendance history")
def my_attendance(service: AttendanceServiceDep, pagination: PaginationDep, date_from: DateFrom = None, date_to: DateTo = None):
    items, total = service.my_attendance(date_from, date_to, pagination.offset, pagination.page_size)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/my-sessions", response_model=Page[SessionWithDate], summary="My work sessions with their breaks")
def my_sessions(service: AttendanceServiceDep, pagination: PaginationDep, date_from: DateFrom = None, date_to: DateTo = None):
    items, total = service.my_sessions(date_from, date_to, pagination.offset, pagination.page_size)
    return Page.build(items, total, pagination.page, pagination.page_size)


# ---- ADMIN / MANAGER: organization attendance. NOTE: fixed paths are declared before "/{attendance_id}".


@router.get("/summary", response_model=AttendanceSummary, summary="Counts for one day (ADMIN, MANAGER)")
def summary(
    _: ManagerDep, service: AttendanceServiceDep,
    date: Annotated[date | None, Query(description="Day to summarize (default: today in the organization's time zone)")] = None,
    department_id: Annotated[uuid.UUID | None, Query()] = None,
):
    """ADMIN: the organization. MANAGER: only their own department."""
    return service.summary(date, department_id)


@router.get("/settings", response_model=SettingsResponse, summary="Attendance rules of the organization (ADMIN, MANAGER)")
def get_settings(_: ManagerDep, service: AttendanceServiceDep):
    return service.get_settings()


@router.put("/settings", response_model=SettingsResponse, summary="Change the attendance rules (ADMIN)")
def update_settings(data: SettingsUpdate, _: AdminDep, service: AttendanceServiceDep):
    """Time zone (IANA name, e.g. Asia/Kolkata), working days (0=Mon..6=Sun), expected start/end time,
    grace period and the minimum hours for a full day. Only the fields you send change."""
    return service.update_settings(data)


@router.get("/employee/{employee_id}", response_model=Page[AttendanceRecord], summary="One employee's attendance history (ADMIN, MANAGER)")
def employee_history(
    employee_id: uuid.UUID, _: ManagerDep, service: AttendanceServiceDep, pagination: PaginationDep,
    date_from: DateFrom = None, date_to: DateTo = None,
):
    """Other organizations' employees (and, for a MANAGER, other departments') are a plain 404."""
    items, total = service.employee_history(employee_id, date_from, date_to, pagination.offset, pagination.page_size)
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/", response_model=Page[AttendanceRecord], summary="Attendance of the organization (ADMIN, MANAGER)")
def list_attendance(
    _: ManagerDep, service: AttendanceServiceDep, pagination: PaginationDep,
    date_from: Annotated[date | None, Query(description="Default: today")] = None,
    date_to: Annotated[date | None, Query(description="Default: same as date_from. Range of at most 31 days")] = None,
    status: Annotated[AttendanceStatus | None, Query(description="PRESENT, LATE, HALF_DAY, ABSENT or ON_LEAVE")] = None,
    department_id: Annotated[uuid.UUID | None, Query()] = None,
    search: Annotated[str | None, Query(max_length=100, description="Employee name or code")] = None,
):
    """ABSENT and ON_LEAVE days without a stored row are derived (never stored), and only once
    the organization's working day and attendance cut-off allow it."""
    items, total = service.list_records(
        date_from=date_from, date_to=date_to, status=status, department_id=department_id, search=search,
        offset=pagination.offset, limit=pagination.page_size,
    )
    return Page.build(items, total, pagination.page, pagination.page_size)


@router.get("/{attendance_id}", response_model=AttendanceDetail, summary="One attendance record with sessions and breaks (ADMIN, MANAGER)")
def get_attendance(attendance_id: uuid.UUID, _: ManagerDep, service: AttendanceServiceDep):
    return service.detail(attendance_id)
