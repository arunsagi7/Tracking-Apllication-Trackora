"""Shared API dependencies: database, authentication, authorization, pagination.

How a request is authorized
---------------------------
1. ``get_current_user``       reads the ``Authorization: Bearer <jwt>`` header, validates the
                              token and loads the user from the database (401 on any failure).
2. ``require_authenticated_user``  additionally rejects disabled users/organizations (403).
3. ``require_roles(...)``     additionally requires one of the listed roles (403).

The organization a request acts in is ALWAYS ``current_user.organization_id``. No endpoint
accepts an organization id from the client for data access, so changing a request parameter
can never move a caller into another organization.
"""

from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.exceptions import ForbiddenError, UnauthorizedError
from app.core.security import InvalidTokenError, TokenExpiredError, decode_access_token
from app.database.session import get_db
from app.models.enums import UserRole
from app.models.user import User
from app.repositories.auth_repository import AuthRepository
from app.repositories.user_repository import UserRepository
from app.services.access_policy import is_deactivated_staff
from app.services.activity_service import ActivityService
from app.services.admin_user_service import AdminUserService
from app.services.analytics_service import AnalyticsService
from app.services.attendance_service import AttendanceService
from app.services.auth_service import AuthService
from app.services.department_service import DepartmentService
from app.services.employee_service import EmployeeService
from app.services.employee_ctc_service import EmployeeCtcService
from app.services.leave_request_service import LeaveRequestService
from app.services.task_workspace_service import TaskWorkspaceService
from app.services.task_collaboration_service import TaskCollaborationService
from app.services.room_service import RoomService
from app.services.chat_service import ChatService
from app.services.presence_service import PresenceService
from app.services.task_kpi_service import TaskKpiService
from app.services.task_performance_service import TaskPerformanceService
from app.services.task_report_service import TaskReportService
from app.services.notification_service import NotificationService
from app.services.organization_service import OrganizationService
from app.services.organization_structure_service import OrganizationStructureService
from app.services.screen_share_service import ScreenShareService

DbDep = Annotated[Session, Depends(get_db)]

# auto_error=False: we raise our own 401 so the body matches the API's error envelope.
bearer_scheme = HTTPBearer(
    auto_error=False,
    scheme_name="BearerAuth",
    description="Paste the access_token returned by POST /api/v1/auth/login (without the word 'Bearer').",
)


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: DbDep,
) -> User:
    """Valid token -> the user it names. Anything else -> 401 with a generic message."""
    if credentials is None:
        raise UnauthorizedError("Not authenticated")
    try:
        claims = decode_access_token(credentials.credentials)
    except TokenExpiredError as exc:
        raise UnauthorizedError("Token has expired") from exc
    except InvalidTokenError as exc:
        raise UnauthorizedError("Invalid authentication token") from exc
    if AuthRepository(db).is_access_token_revoked(claims.token_id):  # logged out
        raise UnauthorizedError("Invalid authentication token")
    user = UserRepository(db).get(claims.user_id)
    if user is None:  # e.g. the account was deleted after the token was issued
        raise UnauthorizedError("Invalid authentication token")
    if claims.token_version != user.token_version:  # password changed/reset since it was issued
        raise UnauthorizedError("Invalid authentication token")
    return user


def require_authenticated_user(user: Annotated[User, Depends(get_current_user)]) -> User:
    if not user.is_active or not user.organization.is_active:
        raise ForbiddenError("This account is disabled")
    if is_deactivated_staff(user):
        raise ForbiddenError("This account is disabled")
    return user


# Administrator roles for which MFA can be enforced (set below, after ADMIN_ROLES is defined).
_MFA_ENFORCEABLE_ROLES: "frozenset[UserRole]" = frozenset()


def require_roles(*roles: UserRole, enforce_mfa: bool = False):
    """Dependency factory: the caller must be authenticated AND hold one of ``roles``.

    When ``enforce_mfa`` is set and ``ADMIN_MFA_ENFORCED`` is on, a caller whose role is an
    administrator role (see ``_MFA_ENFORCEABLE_ROLES``) must have MFA enabled, otherwise the request
    is refused with 403 ``mfa_enrollment_required``. This is the single choke point: an un-enrolled
    admin can still reach the enrollment, self-profile and logout endpoints (which depend only on
    ``require_authenticated_user``), but no protected admin/manager functionality. Non-admin callers
    (managers, employees) are never gated by this check, so their workflows are unchanged.
    """
    allowed = frozenset(roles)

    def dependency(user: Annotated[User, Depends(require_authenticated_user)]) -> User:
        if user.role not in allowed:
            raise ForbiddenError("You do not have permission to perform this action")
        if enforce_mfa and user.role in _MFA_ENFORCEABLE_ROLES and not user.mfa_enabled:
            if get_settings().ADMIN_MFA_ENFORCED:
                raise ForbiddenError(
                    "mfa_enrollment_required: administrators must enroll in MFA before using this "
                    "functionality. Complete enrollment at /api/v1/auth/mfa/setup then /mfa/activate.")
        return user

    return dependency


# Role groups used by the endpoints (see the permission matrix in the README).
ADMIN_ROLES = (UserRole.SUPER_ADMIN, UserRole.ADMIN)
MANAGEMENT_ROLES = (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER)
TASK_MANAGEMENT_ROLES = (*MANAGEMENT_ROLES, UserRole.TEAM_LEAD)
TASK_CREATOR_ROLES = (*TASK_MANAGEMENT_ROLES, UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT)
TEAM_DIRECTORY_ROLES = (*MANAGEMENT_ROLES, UserRole.TEAM_LEAD, UserRole.ACCOUNTANT)
EMPLOYEE_CREATOR_ROLES = (*ADMIN_ROLES, UserRole.ACCOUNTANT)
EMPLOYEE_DIRECTORY_ROLES = (*MANAGEMENT_ROLES, UserRole.ACCOUNTANT)

# MFA enforcement (Phase C4) applies to administrator roles only. An un-enrolled admin is blocked
# from every admin/manager dependency below; managers and employees are never gated.
_MFA_ENFORCEABLE_ROLES = frozenset(ADMIN_ROLES)

CurrentUserDep = Annotated[User, Depends(require_authenticated_user)]
SuperAdminDep = Annotated[User, Depends(require_roles(UserRole.SUPER_ADMIN, enforce_mfa=True))]
AdminDep = Annotated[User, Depends(require_roles(*ADMIN_ROLES, enforce_mfa=True))]
ManagerDep = Annotated[User, Depends(require_roles(*MANAGEMENT_ROLES, enforce_mfa=True))]
TaskManagerDep = Annotated[User, Depends(require_roles(*TASK_MANAGEMENT_ROLES, enforce_mfa=True))]
TaskCreatorDep = Annotated[User, Depends(require_roles(*TASK_CREATOR_ROLES, enforce_mfa=True))]
TeamDirectoryDep = Annotated[User, Depends(require_roles(*TEAM_DIRECTORY_ROLES, enforce_mfa=True))]
EmployeeCreatorDep = Annotated[User, Depends(require_roles(*EMPLOYEE_CREATOR_ROLES, enforce_mfa=True))]
EmployeeDirectoryDep = Annotated[User, Depends(require_roles(*EMPLOYEE_DIRECTORY_ROLES, enforce_mfa=True))]
EmployeeCtcDep = Annotated[User, Depends(require_roles(*EMPLOYEE_CREATOR_ROLES, enforce_mfa=True))]
TeamLeadDep = Annotated[User, Depends(require_roles(UserRole.TEAM_LEAD))]


# ---- services (organization always comes from the authenticated user) --------------------
def get_auth_service(db: DbDep) -> AuthService:
    return AuthService(db)


def get_organization_service(db: DbDep) -> OrganizationService:
    return OrganizationService(db)


def get_organization_structure_service(db: DbDep, user: CurrentUserDep) -> OrganizationStructureService:
    return OrganizationStructureService(db, user.organization_id)


def get_department_service(db: DbDep, user: CurrentUserDep) -> DepartmentService:
    return DepartmentService(db, user.organization_id)


def get_attendance_service(db: DbDep, user: CurrentUserDep) -> AttendanceService:
    return AttendanceService(db, user)


def get_analytics_service(db: DbDep, user: CurrentUserDep) -> AnalyticsService:
    return AnalyticsService(db, user)


def get_activity_service(db: DbDep, user: CurrentUserDep) -> ActivityService:
    return ActivityService(db, user)


def get_employee_service(db: DbDep, user: CurrentUserDep) -> EmployeeService:
    return EmployeeService(db, user.organization_id)


def get_employee_ctc_service(db: DbDep, user: EmployeeCtcDep) -> EmployeeCtcService:
    return EmployeeCtcService(db, user)


def get_leave_request_service(db: DbDep, user: CurrentUserDep) -> LeaveRequestService:
    return LeaveRequestService(db, user)


def get_task_service(db: DbDep, user: CurrentUserDep) -> TaskWorkspaceService:
    return TaskWorkspaceService(db, user)


def get_task_collaboration_service(db: DbDep, user: CurrentUserDep) -> TaskCollaborationService:
    return TaskCollaborationService(db, user)


def get_task_report_service(db: DbDep, user: CurrentUserDep) -> TaskReportService:
    return TaskReportService(db, user)


def get_task_kpi_service(db: DbDep, user: CurrentUserDep) -> TaskKpiService:
    return TaskKpiService(db, user)


def get_task_performance_service(db: DbDep, user: CurrentUserDep) -> TaskPerformanceService:
    return TaskPerformanceService(db, user)


def get_notification_service(db: DbDep, user: CurrentUserDep) -> NotificationService:
    return NotificationService(db, user)


def get_room_service(db: DbDep, user: CurrentUserDep) -> RoomService:
    return RoomService(db, user)


def get_chat_service(db: DbDep, user: CurrentUserDep) -> ChatService:
    return ChatService(db, user)


def get_presence_service(db: DbDep, user: CurrentUserDep) -> PresenceService:
    return PresenceService(db, user)


def get_admin_user_service(db: DbDep, user: CurrentUserDep) -> AdminUserService:
    return AdminUserService(db, user)


@dataclass
class PaginationParams:
    page: int
    page_size: int

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


def get_pagination(
    page: Annotated[int, Query(ge=1, description="1-based page number")] = 1,
    page_size: Annotated[int, Query(ge=1, le=100, description="Items per page (max 100)")] = 20,
) -> PaginationParams:
    return PaginationParams(page=page, page_size=page_size)


PaginationDep = Annotated[PaginationParams, Depends(get_pagination)]
AuthServiceDep = Annotated[AuthService, Depends(get_auth_service)]
OrganizationServiceDep = Annotated[OrganizationService, Depends(get_organization_service)]
OrganizationStructureServiceDep = Annotated[OrganizationStructureService, Depends(get_organization_structure_service)]
DepartmentServiceDep = Annotated[DepartmentService, Depends(get_department_service)]
EmployeeServiceDep = Annotated[EmployeeService, Depends(get_employee_service)]
EmployeeCtcServiceDep = Annotated[EmployeeCtcService, Depends(get_employee_ctc_service)]
LeaveRequestServiceDep = Annotated[LeaveRequestService, Depends(get_leave_request_service)]
TaskServiceDep = Annotated[TaskWorkspaceService, Depends(get_task_service)]
TaskCollaborationServiceDep = Annotated[TaskCollaborationService, Depends(get_task_collaboration_service)]
TaskReportServiceDep = Annotated[TaskReportService, Depends(get_task_report_service)]
TaskKpiServiceDep = Annotated[TaskKpiService, Depends(get_task_kpi_service)]
TaskPerformanceServiceDep = Annotated[TaskPerformanceService, Depends(get_task_performance_service)]
NotificationServiceDep = Annotated[NotificationService, Depends(get_notification_service)]
RoomServiceDep = Annotated[RoomService, Depends(get_room_service)]
ChatServiceDep = Annotated[ChatService, Depends(get_chat_service)]
PresenceServiceDep = Annotated[PresenceService, Depends(get_presence_service)]
AdminUserServiceDep = Annotated[AdminUserService, Depends(get_admin_user_service)]

AttendanceServiceDep = Annotated[AttendanceService, Depends(get_attendance_service)]


def get_screen_share_service(db: DbDep, user: CurrentUserDep) -> ScreenShareService:
    return ScreenShareService(db, user)


ActivityServiceDep = Annotated[ActivityService, Depends(get_activity_service)]
ScreenShareServiceDep = Annotated[ScreenShareService, Depends(get_screen_share_service)]
AnalyticsServiceDep = Annotated[AnalyticsService, Depends(get_analytics_service)]
