"""Who may see or change which employee record. Pure functions, easy to test.

* SUPER_ADMIN / ADMIN : every employee of their own organization (callers already scope
                        queries by organization, so records of other organizations never get here).
* MANAGER             : employees of the manager's own department, plus the manager's own profile.
* EMPLOYEE            : only their own profile.
"""

import uuid

from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.user import User

# Fields a MANAGER may change on an employee of their department. Anything structural
# (name, code, department, joining date) stays with ADMIN.
MANAGER_EDITABLE_FIELDS = frozenset({"designation", "phone", "employment_status"})


def manager_department_id(user: User) -> uuid.UUID | None:
    return user.employee.department_id if user.employee else None


def is_deactivated_staff(user: User) -> bool:
    """Staff whose employee profile is INACTIVE have left: they may not sign in or use the API.

    ADMIN / SUPER_ADMIN accounts are switched off with ``is_active`` instead, so an administrator can never lock the
    organization out by editing their own employee profile.
    """
    return (user.role not in (UserRole.SUPER_ADMIN, UserRole.ADMIN) and user.employee is not None
            and user.employee.employment_status == EmploymentStatus.INACTIVE)


def can_view_employee(user: User, employee: Employee) -> bool:
    if employee.organization_id != user.organization_id:
        return False
    if user.role in (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.ACCOUNTANT):
        return True
    if employee.user_id == user.id:
        return True
    if user.role == UserRole.MANAGER:
        department_id = manager_department_id(user)
        return department_id is not None and employee.department_id == department_id
    if user.role == UserRole.TEAM_LEAD:
        return employee.reports_to_user_id == user.id
    return False
