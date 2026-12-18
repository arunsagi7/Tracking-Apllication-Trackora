import uuid
from datetime import date, datetime, time
from decimal import Decimal
from enum import StrEnum
from typing import Annotated

from pydantic import Field, field_validator, model_validator

from app.models.enums import AttendanceStatus, SessionStatus
from app.schemas.common import InputModel, ORMModel


class WorkState(StrEnum):
    NOT_CLOCKED_IN = "NOT_CLOCKED_IN"   # no open session, nothing recorded today
    WORKING = "WORKING"
    ON_BREAK = "ON_BREAK"
    CLOCKED_OUT = "CLOCKED_OUT"         # no open session, but worked earlier today


class BreakResponse(ORMModel):
    id: uuid.UUID
    break_start_at: datetime
    break_end_at: datetime | None
    duration_seconds: int
    status: SessionStatus


class WorkSessionResponse(ORMModel):
    id: uuid.UUID
    attendance_id: uuid.UUID
    clock_in_at: datetime
    clock_out_at: datetime | None
    status: SessionStatus
    total_work_seconds: int  # NET of completed breaks (0 while the session is open)
    breaks: list[BreakResponse] = []


class SessionWithDate(WorkSessionResponse):
    attendance_date: date


class ActiveSession(ORMModel):
    id: uuid.UUID
    clock_in_at: datetime
    work_seconds: int    # net so far (running breaks excluded), measured by the server at `server_time`
    break_seconds: int   # breaks so far in this session, including a running one


class ActiveBreak(ORMModel):
    id: uuid.UUID
    break_start_at: datetime
    seconds: int


class AllowedActions(ORMModel):
    clock_in: bool
    clock_out: bool
    break_start: bool
    break_end: bool


class MyStatus(ORMModel):
    """The server's view of "where am I right now". The UI only enables what `allowed_actions` says."""

    state: WorkState
    server_time: datetime
    timezone: str
    attendance_date: date | None
    attendance_status: AttendanceStatus | None
    first_clock_in: datetime | None
    last_clock_out: datetime | None
    today_work_seconds: int
    today_break_seconds: int
    active_session: ActiveSession | None
    active_break: ActiveBreak | None
    allowed_actions: AllowedActions
    # Org-wide setting: when true, the desktop app clocks the employee in automatically while
    # state == NOT_CLOCKED_IN (a manual clock-out, which yields CLOCKED_OUT, suppresses it until next day).
    auto_clock_in: bool
    # Automatic mode: the last session ended by an offline auto clock-out, so the app may auto clock-in again.
    auto_clocked_out: bool = False


class AttendanceRecord(ORMModel):
    """One employee-day. `is_recorded` is false for days derived as ABSENT / ON_LEAVE (no row exists)."""

    id: uuid.UUID | None
    is_recorded: bool
    employee_id: uuid.UUID
    employee_code: str
    employee_name: str
    department_id: uuid.UUID | None
    department_name: str | None
    attendance_date: date
    status: AttendanceStatus
    first_clock_in: datetime | None
    last_clock_out: datetime | None
    total_work_seconds: int   # completed sessions only
    total_break_seconds: int
    live_work_seconds: int = 0  # extra net time of a session that is still open right now
    live_state: WorkState | None = None  # WORKING / ON_BREAK while a session is open, else null
    notes: str | None = None


class AttendanceDetail(AttendanceRecord):
    sessions: list[WorkSessionResponse]


class AttendanceSummary(ORMModel):
    date: date
    timezone: str
    is_working_day: bool
    absence_counted: bool          # false until the attendance cut-off has passed
    cutoff_time: time
    total_employees: int           # active employees in scope
    present: int                   # PRESENT + LATE + HALF_DAY records of that date
    late: int
    half_day: int
    absent: int
    on_leave: int
    working_now: int               # open sessions right now, no break running
    on_break: int                  # open sessions right now with a break running
    total_work_seconds: int        # completed + in-progress net time of that date
    server_time: datetime


class SettingsResponse(ORMModel):
    timezone: str
    working_days: list[int]
    expected_start_time: time
    expected_end_time: time
    grace_period_minutes: int
    half_day_min_hours: Decimal
    is_default: bool  # true until an admin saves their own rules
    auto_clock_in_enabled: bool  # org-wide automatic clock-in (ADMIN-controlled); false by default


class SettingsUpdate(InputModel):
    timezone: Annotated[str, Field(min_length=1, max_length=64)] | None = None
    working_days: list[Annotated[int, Field(ge=0, le=6)]] | None = None
    expected_start_time: time | None = None
    expected_end_time: time | None = None
    grace_period_minutes: Annotated[int, Field(ge=0, le=240)] | None = None
    half_day_min_hours: Annotated[Decimal, Field(ge=0, le=24, decimal_places=2)] | None = None
    auto_clock_in_enabled: bool | None = None

    @field_validator("working_days")
    @classmethod
    def _days(cls, value: list[int] | None) -> list[int] | None:
        if value is None:
            return None
        if not value:
            raise ValueError("Choose at least one working day")
        return sorted(set(value))

    @model_validator(mode="after")
    def _not_null(self) -> "SettingsUpdate":
        for field in self.model_fields_set:
            if getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self
