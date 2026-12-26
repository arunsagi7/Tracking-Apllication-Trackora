"""Enumerations shared by models, schemas and services."""

from enum import StrEnum


class UserRole(StrEnum):
    SUPER_ADMIN = "SUPER_ADMIN"
    ADMIN = "ADMIN"
    MANAGER = "MANAGER"
    TEAM_LEAD = "TEAM_LEAD"
    EMPLOYEE = "EMPLOYEE"
    CONSULTANT = "CONSULTANT"
    ACCOUNTANT = "ACCOUNTANT"
    GUEST = "GUEST"


class EmploymentStatus(StrEnum):
    ACTIVE = "ACTIVE"
    INACTIVE = "INACTIVE"
    ON_LEAVE = "ON_LEAVE"


class AttendanceStatus(StrEnum):
    PRESENT = "PRESENT"
    ABSENT = "ABSENT"
    LATE = "LATE"
    HALF_DAY = "HALF_DAY"
    ON_LEAVE = "ON_LEAVE"


class SessionStatus(StrEnum):
    """Used by work sessions and break sessions."""

    ACTIVE = "ACTIVE"
    COMPLETED = "COMPLETED"


class ActivityState(StrEnum):
    """Whether the employee was interacting with the computer (idle = no input past the threshold)."""

    ACTIVE = "ACTIVE"
    IDLE = "IDLE"
