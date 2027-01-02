from fastapi import APIRouter

from app.api.v1.endpoints import (
    rooms,
    chat,
    presence,
    activity,
    admins,
    analytics,
    attendance,
    auth,
    departments,
    employees,
    health,
    leave_requests,
    notifications,
    tasks,
    organizations,
    organization_structure,
    platform_organizations,
    recordings,
    screen_share,
    screenshots,
    talent_profiles,
)

api_router = APIRouter()
api_router.include_router(health.router, tags=["Health"])
# Public: register + login. /auth/me and /auth/logout require a token.
api_router.include_router(auth.router, prefix="/auth", tags=["Authentication"])
# Everything below requires a valid access token; each route states which roles may call it.
api_router.include_router(organizations.router, prefix="/organizations", tags=["Organizations"])
api_router.include_router(platform_organizations.router, prefix="/platform", tags=["Platform Organizations"])
api_router.include_router(departments.router, prefix="/departments", tags=["Departments"])
api_router.include_router(organization_structure.router, prefix="/organization-structure", tags=["Organization Structure"])
api_router.include_router(employees.router, prefix="/employees", tags=["Employees"])
api_router.include_router(admins.router, prefix="/admins", tags=["Admins"])
api_router.include_router(attendance.router, prefix="/attendance", tags=["Attendance"])
api_router.include_router(leave_requests.router, prefix="/leave-requests", tags=["Leave requests"])
api_router.include_router(tasks.router, prefix="/tasks", tags=["Tasks"])
api_router.include_router(notifications.router, prefix="/notifications", tags=["Notifications"])
api_router.include_router(activity.policy_router, prefix="/monitoring", tags=["Monitoring policy"])
api_router.include_router(activity.router, prefix="/activity", tags=["Activity"])
api_router.include_router(analytics.router, prefix="/analytics", tags=["Analytics"])
api_router.include_router(screen_share.router, prefix="/screen-share", tags=["Screen sharing"])
api_router.include_router(screenshots.router, prefix="/screenshots", tags=["Screenshots"])
api_router.include_router(recordings.router, prefix="/recordings", tags=["Screen recordings"])
api_router.include_router(talent_profiles.router, prefix="/talent-profiles", tags=["Billion Talent Profiles"])
api_router.include_router(rooms.router, prefix="/rooms", tags=["Rooms (virtual office)"])
api_router.include_router(chat.router, prefix="/chat", tags=["Chat (virtual office)"])
api_router.include_router(presence.router, prefix="/presence", tags=["Presence (virtual office)"])
