"""Importing this package registers every model on Base.metadata (used by Alembic)."""

from app.models.activity import ActivityStateEvent, ActivityReclassificationEvent, ApplicationUsageEvent, MonitoringPolicyAcceptance
from app.models.analytics import AnalyticsSettings, ApplicationCategory, ApplicationIcon
from app.models.attendance import Attendance, BreakSession, OrganizationAttendanceSettings, WorkSession
from app.models.department import Department
from app.models.employee import Employee
from app.models.employee_ctc import EmployeeCtc
from app.models.employee_document import EmployeeDocument
from app.models.enums import ActivityState, AttendanceStatus, EmploymentStatus, SessionStatus, UserRole
from app.models.organization import Organization
from app.models.organization_structure_option import OrganizationStructureOption
from app.models.room import (
    GuestAccessGrant, GuestRoomAccessRequest, Room, RoomAllowedMember,
    RoomJoinRequest, RoomKnockRequest, RoomLock, RoomType,
)
from app.models.chat_message import ChatMessage
from app.models.presence import Presence, PresenceStatus
from app.models.notification import Notification, NotificationEventType
from app.models.task import RecurringTaskDefinition, Task, TaskPriority, TaskQuality, TaskStatus
from app.models.task_collaboration import (
    TaskProject, TaskProjectMode, TaskRequest, TaskRequestAttachment,
    TaskRequestAttachmentKind, TaskRequestRound, TaskRequestStatus,
)
from app.models.task_assignment import AdopsFlow, AdopsFlowStatus, InterTeamCounter, InterTeamStatus, InterTeamWorkflow, TaskAssignment
from app.models.task_timer import PauseType, TaskPauseLog, TimerSession
from app.models.task_attachment import TaskAttachment
from app.models.task_activity import TaskActivityAction, TaskActivityLog
from app.models.task_work_schedule import TaskWorkSchedule
from app.models.task_kpi import RecurringKpiTarget, WeeklyKpiOverride
from app.models.task_correction import CorrectionStatus, TaskCorrectionRequest
from app.models.leave_request import LeaveRequest, LeaveStatus, LeaveType
from app.models.screen_share import (
    DesktopPresence, LiveMonitoringAuthorization, ScreenShareAuditEvent, ScreenShareRequest,
)
from app.models.recording import Recording, RecordingAccessEvent
from app.models.screenshot import Screenshot, ScreenshotAccessEvent
from app.models.security import EmailVerificationToken, LoginAttempt, MfaRecoveryCode, MfaResetAuditEvent, PasswordResetToken, RateLimitEvent, RefreshToken, RevokedAccessToken, SsoHandoffCode
from app.models.user import User
from app.models.talent_profile import TalentProfile, TalentProfileAttachment

__all__ = [
    "TalentProfile", "TalentProfileAttachment", "ActivityState", "ActivityStateEvent", "ActivityReclassificationEvent", "AnalyticsSettings", "ApplicationCategory", "ApplicationIcon", "ApplicationUsageEvent", "MonitoringPolicyAcceptance",
    "DesktopPresence", "LiveMonitoringAuthorization", "ScreenShareAuditEvent", "ScreenShareRequest", "Recording", "RecordingAccessEvent", "Screenshot", "ScreenshotAccessEvent",
    "Attendance", "AttendanceStatus", "BreakSession", "Department", "Employee", "EmploymentStatus", "LoginAttempt", "Organization", "OrganizationAttendanceSettings",
    "EmployeeCtc", "EmployeeDocument", "OrganizationStructureOption", "LeaveRequest", "LeaveStatus", "LeaveType", "Task", "RecurringTaskDefinition", "TaskPriority", "TaskQuality", "TaskStatus", "TaskProject", "TaskProjectMode", "TaskRequest", "TaskRequestAttachment", "TaskRequestAttachmentKind", "TaskRequestRound", "TaskRequestStatus", "TaskAssignment", "InterTeamWorkflow", "InterTeamStatus", "AdopsFlow", "AdopsFlowStatus", "InterTeamCounter", "TaskWorkSchedule", "RecurringKpiTarget", "WeeklyKpiOverride", "Notification", "NotificationEventType", "PauseType", "TaskPauseLog", "TimerSession", "TaskAttachment", "TaskActivityAction", "TaskActivityLog", "CorrectionStatus", "TaskCorrectionRequest", "EmailVerificationToken", "MfaRecoveryCode", "MfaResetAuditEvent", "PasswordResetToken", "RateLimitEvent", "RefreshToken", "RevokedAccessToken", "SsoHandoffCode", "GuestAccessGrant", "GuestRoomAccessRequest", "Room", "RoomAllowedMember", "RoomJoinRequest", "RoomKnockRequest", "RoomLock", "RoomType", "ChatMessage", "Presence", "PresenceStatus", "SessionStatus", "User", "UserRole", "WorkSession",
]
