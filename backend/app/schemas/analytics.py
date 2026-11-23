import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from app.schemas.common import InputModel, ORMModel

# What each measurement means. They are different things and are never added together or swapped.
DEFINITIONS: dict[str, str] = {
    "attendance": "Time clocked in as a work session, minus breaks (from clock-in / clock-out).",
    "active": "Time the desktop app recorded the employee using the keyboard or mouse (ACTIVE state).",
    "idle": "Time the desktop app recorded no keyboard or mouse use for longer than the idle threshold.",
    "break": "Time spent on breaks during work sessions.",
    "app_usage": "Time a foreground application was recorded during ACTIVE periods. Idle time is never counted as application use.",
    "gap": "Attendance time is usually larger than active + idle: the desktop app records only while it runs "
           "and the policy is accepted, so some attendance time has no activity data.",
}


class _Range(ORMModel):
    date_from: date
    date_to: date
    timezone: str


class Overview(_Range):
    total_employees: int
    working_now: int
    on_break_now: int
    employees_with_activity: int
    attendance_seconds: int
    active_seconds: int
    idle_seconds: int
    break_seconds: int
    recorded_app_seconds: int
    avg_active_seconds: int
    avg_idle_seconds: int
    definitions: dict[str, str] = DEFINITIONS


class EmployeeRow(ORMModel):
    employee_id: uuid.UUID
    employee_code: str
    employee_name: str
    department_id: uuid.UUID | None
    department_name: str | None
    attendance_seconds: int
    active_seconds: int
    idle_seconds: int
    break_seconds: int
    has_activity: bool
    top_app: str | None
    top_app_seconds: int
    last_activity_at: datetime | None


EmployeeSort = Literal["name", "code", "department", "attendance", "active", "idle", "break", "last_activity"]


class EmployeePage(_Range):
    items: list[EmployeeRow]
    total: int
    page: int
    page_size: int


class DayRow(ORMModel):
    date: date
    attendance_seconds: int
    active_seconds: int
    idle_seconds: int
    break_seconds: int
    app_seconds: int


class AppRow(ORMModel):
    app_name: str
    category: str | None
    total_seconds: int
    percent: float
    sessions: int
    employees: int


class CategoryRow(ORMModel):
    category: str | None
    total_seconds: int
    percent: float


class EmployeeDetail(_Range):
    employee: EmployeeRow
    days: list[DayRow]
    apps: list[AppRow]


class AppsResponse(_Range):
    total_seconds: int
    apps: list[AppRow]
    categories: list[CategoryRow]


class IdleDay(ORMModel):
    date: date
    idle_seconds: int
    periods: int
    longest_seconds: int


class IdleEmployee(ORMModel):
    employee_id: uuid.UUID
    employee_code: str
    employee_name: str
    department_name: str | None
    idle_seconds: int
    periods: int
    longest_seconds: int


class IdleResponse(_Range):
    total_idle_seconds: int
    active_seconds: int
    periods: int
    avg_period_seconds: int
    longest_period_seconds: int
    daily: list[IdleDay]
    employees: list[IdleEmployee]


class TrendPoint(ORMModel):
    bucket: date
    attendance_seconds: int
    active_seconds: int
    idle_seconds: int
    break_seconds: int
    app_seconds: int


class AppTrendPoint(ORMModel):
    bucket: date
    apps: dict[str, int]
    other_seconds: int


class TrendsResponse(_Range):
    granularity: Literal["day", "week", "month"]
    points: list[TrendPoint]
    top_apps: list[str]
    app_points: list[AppTrendPoint]


class AppShare(ORMModel):
    app_name: str
    seconds: int


class DepartmentRow(ORMModel):
    department_id: uuid.UUID | None
    department_name: str
    employee_count: int
    employees_with_activity: int
    attendance_seconds: int
    active_seconds: int
    idle_seconds: int
    break_seconds: int
    avg_active_seconds: int
    avg_idle_seconds: int
    top_apps: list[AppShare]


class DepartmentsResponse(_Range):
    items: list[DepartmentRow]


# ---- configuration -----------------------------------------------------------------------------------
Category = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
AppName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]


class CategoryItem(ORMModel):
    app_name: str
    category: str


class CategoryConfig(ORMModel):
    classification_policy: str
    categories: list[CategoryItem]
    note: str = ("Applications have no category until an administrator assigns one. Trackora does not "
                 "label any application productive or unproductive by itself.")


class SetCategory(InputModel):
    app_name: AppName
    category: Category | None = None  # None removes the category


class SetPolicy(InputModel):
    classification_policy: Annotated[str, Field(max_length=4000)]


class AppIconOut(ORMModel):
    app_name: str
    display_name: str | None
    icon: str  # data:image/png;base64,...


class AppIconsResponse(ORMModel):
    items: list[AppIconOut]
