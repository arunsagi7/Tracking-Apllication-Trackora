import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import StringConstraints

from app.schemas.common import InputModel, ORMModel

ShareState = Literal["WORKING", "REQUEST_PENDING", "SHARING", "REQUEST_REJECTED", "OFFLINE", "SESSION_ENDED"]
RequestStatus = Literal["PENDING", "APPROVED", "ACTIVE", "REJECTED", "ENDED", "EXPIRED", "CANCELLED"]
ShareMode = Literal["CONSENT", "DIRECT"]
DirectState = Literal["CONSENT_ONLY", "NOTICE_PERIOD", "DIRECT_ACTIVE", "DISABLED_ON_SERVER"]


class CreateShareRequest(InputModel):
    employee_id: uuid.UUID


class StartDirectView(InputModel):
    employee_id: uuid.UUID
    # Mandatory: why the viewer needs to see this screen now. Stored in the log and shown to the employee.
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=500)]


class CreateAuthorization(InputModel):
    authorization_reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=120)]
    legal_review_reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=200)]
    legal_review_approved_on: date
    effective_at: datetime | None = None  # default and minimum: now + the notice period


class RevokeAuthorization(InputModel):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=200)]


class StopRequest(InputModel):
    reason: Annotated[str, StringConstraints(max_length=32)] | None = None


class ShareRequestOut(ORMModel):
    id: uuid.UUID
    employee_id: uuid.UUID
    status: RequestStatus
    requested_at: datetime
    expires_at: datetime
    responded_at: datetime | None
    started_at: datetime | None
    ended_at: datetime | None
    end_reason: str | None
    mode: ShareMode = "CONSENT"
    reason: str | None = None


class MonitorRow(ORMModel):
    employee_id: uuid.UUID
    employee_code: str
    employee_name: str
    department: str | None
    attendance_status: str | None
    work_session_status: Literal["WORKING", "ON_BREAK", "ENDED", "NONE"]
    online: bool
    state: ShareState
    request_id: uuid.UUID | None
    request_status: RequestStatus | None
    end_reason: str | None
    can_request: bool
    cannot_request_reason: str | None
    direct_can_start: bool = False
    direct_unavailable_reason: str | None = None
    request_mode: ShareMode | None = None


class MonitorList(ORMModel):
    configured: bool
    online_count: int
    sharing_count: int
    items: list[MonitorRow]
    direct_state: DirectState = "CONSENT_ONLY"
    direct_effective_at: datetime | None = None


class ViewerToken(ORMModel):
    url: str
    token: str
    room: str
    expires_in: int
    request: ShareRequestOut


class PendingForEmployee(ORMModel):
    id: uuid.UUID
    status: RequestStatus
    requested_by_name: str
    requested_by_role: str
    requested_at: datetime
    expires_at: datetime


class PublisherToken(ORMModel):
    url: str
    token: str
    room: str
    expires_in: int
    request: ShareRequestOut


class DirectForEmployee(ORMModel):
    """A direct live view that is about to start: the app shows the red indicator with this, then publishes."""

    id: uuid.UUID
    requested_by_name: str
    requested_by_role: str
    reason: str
    requested_at: datetime
    expires_at: datetime


class MyPending(ORMModel):
    configured: bool
    server_time: datetime
    request: PendingForEmployee | None
    direct: DirectForEmployee | None = None


class Heartbeat(ORMModel):
    status: RequestStatus
    keep_sharing: bool
    end_reason: str | None


class AuditEventOut(ORMModel):
    id: uuid.UUID
    request_id: uuid.UUID
    employee_id: uuid.UUID
    employee_name: str
    actor_user_id: uuid.UUID | None
    actor_name: str | None
    event_type: str
    detail: str | None
    occurred_at: datetime


class AuthorizationOut(ORMModel):
    id: uuid.UUID
    policy_version: str
    authorization_reference: str
    legal_review_reference: str
    legal_review_approved_on: date
    approved_by_user_id: uuid.UUID
    approved_by_name: str | None
    notice_published_at: datetime
    effective_at: datetime
    revoked_at: datetime | None
    revoked_by_user_id: uuid.UUID | None
    revoked_by_name: str | None
    revocation_reason: str | None
    created_at: datetime


class LiveMonitoringStatus(ORMModel):
    organization_id: uuid.UUID
    state: DirectState
    server_allows_direct: bool
    notice_days: int
    current_policy_version: str
    direct_policy_version: str
    authorization: AuthorizationOut | None
    employees_total: int        # active employees of the organization (while an authorization is open)
    employees_accepted: int     # ... who accepted policy v4 after the notice was published
    history: list[AuthorizationOut]  # administrators only
    server_time: datetime


class SessionViewer(ORMModel):
    user_id: uuid.UUID | None
    name: str | None
    joined_at: datetime


class SessionOut(ORMModel):
    """One live view or request, with everything the audit needs (no screen content)."""

    id: uuid.UUID
    mode: ShareMode
    status: RequestStatus
    organization_id: uuid.UUID
    employee_id: uuid.UUID
    employee_name: str
    employee_code: str
    department: str | None
    requested_by_user_id: uuid.UUID
    requested_by_name: str | None
    requested_by_role: str | None
    reason: str | None
    authorization_reference: str | None
    policy_version: str | None
    requested_at: datetime
    started_at: datetime | None
    ended_at: datetime | None
    end_reason: str | None
    viewers: list[SessionViewer]
