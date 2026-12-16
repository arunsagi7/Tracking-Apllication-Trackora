import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, StringConstraints

from app.models.enums import ActivityState
from app.schemas.common import InputModel, ORMModel

MAX_BATCH = 500


class PolicyResponse(ORMModel):
    version: str
    title: str
    summary: str
    collected: list[str]
    not_collected: list[str]
    purposes: list[str]
    screen_sharing: list[str] = []
    # Policy v4 (organizations that authorized admin-direct live monitoring); empty for v3.
    audit_and_retention: list[str] = []
    employee_rights: list[str] = []
    sensitive_information: list[str] = []
    direct_monitoring: bool = False
    direct_monitoring_effective_at: datetime | None = None
    accepted: bool
    accepted_at: datetime | None


class AcceptPolicyRequest(InputModel):
    version: Annotated[str, StringConstraints(min_length=1, max_length=32)]


class TrackingStatus(ORMModel):
    """The server's answer to "may the desktop app record right now?"."""

    allowed: bool
    reason: Literal["OK", "NO_EMPLOYEE_PROFILE", "EMPLOYEE_INACTIVE", "POLICY_NOT_ACCEPTED", "NOT_CLOCKED_IN", "ON_BREAK"]
    policy_version: str
    policy_accepted: bool
    work_session_id: uuid.UUID | None
    server_time: datetime
    # True only when the employee accepted a policy version that discloses website-domain recording.
    # The desktop app reads browser addresses only while this is true.
    website_tracking: bool = False


class AppUsageIn(InputModel):
    client_event_id: uuid.UUID
    app_name: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    process_id: Annotated[int, Field(ge=0, le=4294967295)]
    # Website domain when the application is a browser. Reduced to the bare host on the server.
    domain: Annotated[str, StringConstraints(max_length=2048)] | None = None
    started_at: AwareDatetime
    ended_at: AwareDatetime


class StateIn(InputModel):
    client_event_id: uuid.UUID
    state: ActivityState
    started_at: AwareDatetime
    ended_at: AwareDatetime


class UploadRequest(InputModel):
    """Only the work session id is sent. Employee and organization come from the access token."""

    work_session_id: uuid.UUID
    app_events: list[AppUsageIn] = Field(default_factory=list, max_length=MAX_BATCH)
    state_events: list[StateIn] = Field(default_factory=list, max_length=MAX_BATCH)


class RejectedEvent(ORMModel):
    client_event_id: uuid.UUID
    reason: str


class UploadResult(ORMModel):
    accepted: int
    duplicates: int
    rejected: int
    rejected_events: list[RejectedEvent]


class TimelineItem(ORMModel):
    kind: Literal["APP", "STATE"]
    started_at: datetime
    ended_at: datetime
    duration_seconds: int
    app_name: str | None = None
    process_id: int | None = None
    domain: str | None = None
    state: ActivityState | None = None
    # STATE items: the desktop app's id for the segment (used to ask for idle time to count as work),
    # and the status of that request (PENDING / APPROVED / REJECTED) if one was made.
    client_event_id: uuid.UUID | None = None
    idle_request_status: str | None = None


class Timeline(ORMModel):
    employee_id: uuid.UUID
    employee_name: str
    date: date
    timezone: str
    items: list[TimelineItem]


class AppUsageRow(ORMModel):
    app_name: str
    total_seconds: int
    employees: int


class AppUsageSummary(ORMModel):
    date_from: date
    date_to: date
    total_seconds: int
    apps: list[AppUsageRow]


class WebsiteUsageRow(ORMModel):
    domain: str
    total_seconds: int
    employees: int
    # Browsers the website was used in (e.g. ["Google Chrome", "Microsoft Edge"]), most time first.
    browsers: list[str] = []


class WebsiteUsageSummary(ORMModel):
    date_from: date
    date_to: date
    total_seconds: int
    websites: list[WebsiteUsageRow]


class IdleRow(ORMModel):
    employee_id: uuid.UUID
    employee_code: str
    employee_name: str
    department_name: str | None
    idle_seconds: int
    active_seconds: int
    idle_periods: int


class IdleSummary(ORMModel):
    date_from: date
    date_to: date
    total_idle_seconds: int
    total_active_seconds: int
    employees: list[IdleRow]


class ReportWebsite(ORMModel):
    domain: str
    seconds: int


class ReportApp(ORMModel):
    app_name: str
    seconds: int
    # For a browser: time on each website domain inside it (tabs), most time first.
    websites: list[ReportWebsite] = []


class ReportRow(ORMModel):
    employee_id: uuid.UUID
    employee_code: str
    employee_name: str
    department_name: str | None
    date: date
    total_usage_seconds: int
    idle_seconds: int
    active_seconds: int
    apps: list[ReportApp]


class ActivityReport(ORMModel):
    date_from: date
    date_to: date
    timezone: str
    rows: list[ReportRow]


class MyDailyActivity(ORMModel):
    date: date
    active_seconds: int
    idle_seconds: int


class MyAppUsage(ORMModel):
    app_name: str
    total_seconds: int
    # For a browser: time on each website domain inside it (tabs), most time first.
    websites: list["MyWebsiteUsage"] = []


class MyWebsiteUsage(ORMModel):
    domain: str
    total_seconds: int


MyAppUsage.model_rebuild()


class ReclassifyIdleRequest(InputModel):
    client_event_id: uuid.UUID
    reason: Annotated[str, StringConstraints(max_length=200)] | None = None


class ReclassifyResult(ORMModel):
    reclassified: bool
    client_event_id: uuid.UUID
    state: str
    seconds: int
    # Idle time now needs an admin's approval: the request's status (PENDING until someone decides).
    request_status: str | None = None


# ---- Idle time -> work requests (employee reason, admin approval) ------------------------------
class IdleRequestCreate(InputModel):
    client_event_id: uuid.UUID
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=500)]


class IdleRequestDecision(InputModel):
    decision: Literal["APPROVE", "REJECT"]
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None


class IdleRequestResponse(ORMModel):
    id: uuid.UUID
    employee_id: uuid.UUID
    employee_code: str
    employee_name: str
    department_name: str | None
    client_event_id: uuid.UUID
    idle_started_at: datetime
    idle_ended_at: datetime
    idle_seconds: int
    reason: str
    status: str
    requested_at: datetime
    decided_by_name: str | None
    decided_at: datetime | None
    admin_note: str


class MyActivitySummary(ORMModel):
    """The signed-in employee's own activity over a date range (self-service, no cross-employee data)."""

    date_from: date
    date_to: date
    timezone: str
    total_active_seconds: int
    total_idle_seconds: int
    daily: list[MyDailyActivity]
    apps: list[MyAppUsage]
    websites: list[MyWebsiteUsage] = []


# ---- Application icons (sent once per application by the desktop app) ---------------------------
MAX_ICONS_PER_REQUEST = 20
MAX_ICON_BYTES = 24 * 1024


class AppIconIn(InputModel):
    app_name: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    display_name: Annotated[str, StringConstraints(max_length=120)] | None = None
    png_base64: Annotated[str, StringConstraints(min_length=1, max_length=64 * 1024)]


class AppIconUpload(InputModel):
    icons: list[AppIconIn] = Field(min_length=1, max_length=MAX_ICONS_PER_REQUEST)


class RejectedIcon(ORMModel):
    app_name: str
    reason: str


class AppIconResult(ORMModel):
    stored: int
    already_known: int
    rejected: list[RejectedIcon]


class KnownAppIcons(ORMModel):
    app_names: list[str]
