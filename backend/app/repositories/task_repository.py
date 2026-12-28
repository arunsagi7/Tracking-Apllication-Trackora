import re
import uuid
from collections.abc import Sequence

from sqlalchemy import Row, nulls_last, or_, select
from sqlalchemy.orm import Session, aliased

from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import UserRole
from app.models.task import RecurringTaskDefinition, Task, TaskStatus
from app.models.task_assignment import TaskAssignment
from app.models.user import User
from app.repositories.pagination import count_rows

_Assigner = aliased(User)


def department_work_clause(organization_id: uuid.UUID, department_id: uuid.UUID):
    """HRMS ``department_work_q``: a task belongs to a department through the person doing it, so a task for
    Uma (Tech) is Tech work even when a team lead from another department is its reporter. Unassigned
    tasks fall back to the task's own department."""
    members = select(Employee.id).where(Employee.organization_id == organization_id,
                                        Employee.department_id == department_id)
    shared = select(TaskAssignment.id).where(TaskAssignment.task_id == Task.id)
    return or_(
        Task.assigned_to_employee_id.in_(members),
        shared.where(TaskAssignment.employee_id.in_(members)).exists(),
        Task.assigned_to_employee_id.is_(None) & ~shared.exists() & (Task.department_id == department_id),
    )


def team_lead_board_clause(organization_id: uuid.UUID, department_id: uuid.UUID, lead_user_id: uuid.UUID,
                           own_department: bool):
    """A team lead's Departments board (HRMS ``team`` / ``department_mine``): their own department shows all of
    its work; another department shows only the work they report on or created there."""
    clause = department_work_clause(organization_id, department_id)
    if own_department:
        # A lead's own tasks live in their personal Tasks workspace. Their department board
        # lists work created by other people in the department, including other team leads.
        lead_employee_id = select(Employee.id).where(Employee.user_id == lead_user_id).scalar_subquery()
        shared_with_lead = select(TaskAssignment.id).where(
            TaskAssignment.task_id == Task.id,
            TaskAssignment.employee_id == lead_employee_id,
        ).exists()
        # Keep a lead's ordinary self-created work in their personal workspace, but show
        # recurring occurrences on the department board so the lead can see the schedules
        # they created for department members alongside the rest of the team's workload.
        return clause & (
            Task.created_by_user_id.is_(None) | (Task.created_by_user_id != lead_user_id)
            | Task.recurring_source_id.is_not(None)
        ) \
            & (Task.assigned_to_employee_id.is_(None) | (Task.assigned_to_employee_id != lead_employee_id)) \
            & ~shared_with_lead
    return clause & or_(Task.reporter_user_id == lead_user_id, Task.created_by_user_id == lead_user_id)


def cross_department_clause():
    """SQL test for an HRMS cross-department task: an employee or team lead created it for a department
    other than their own. Admin- and manager-created tasks are never department requests."""
    creator = aliased(User)
    creator_employee = aliased(Employee)
    return Task.department_id.is_not(None) & (
        select(creator.id)
        .join(creator_employee, creator_employee.user_id == creator.id)
        .where(
            creator.id == Task.created_by_user_id,
            creator.role.in_((UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.TEAM_LEAD)),
            or_(creator_employee.department_id.is_(None), creator_employee.department_id != Task.department_id),
        )
        .exists()
    )


class TaskRepository:
    """Every query is filtered by organization_id (tenant isolation)."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def add(self, task: Task) -> Task:
        self.db.add(task)
        self.db.flush()
        return task

    def get(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> Task | None:
        return self.db.scalar(
            select(Task).where(Task.organization_id == organization_id, Task.id == task_id)
        )

    def get_row(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> Row | None:
        return self.db.execute(
            self._rows_query(organization_id).where(Task.id == task_id)
        ).first()

    def _rows_query(self, organization_id: uuid.UUID):
        # One query carries assignee name/code, department name and assigner email (no N+1 per row).
        return (
            select(
                Task,
                Employee.first_name,
                Employee.last_name,
                Employee.employee_code,
                Department.name,
                _Assigner.email,
            )
            .outerjoin(Employee, Task.assigned_to_employee_id == Employee.id)
            .outerjoin(Department, Task.department_id == Department.id)
            .outerjoin(_Assigner, Task.assigned_by_user_id == _Assigner.id)
            .where(Task.organization_id == organization_id)
        )

    def list(
        self,
        organization_id: uuid.UUID,
        *,
        assigned_to_employee_id: uuid.UUID | None = None,
        include_unassigned_created_by: uuid.UUID | None = None,
        department_id: uuid.UUID | None = None,
        reporter_user_id: uuid.UUID | None = None,
        reports_to_user_id: uuid.UUID | None = None,
        created_by_department_scope: uuid.UUID | None = None,
        unassigned_only: bool = False,
        department_request_status: str | None = None,
        statuses: Sequence[TaskStatus] | None = None,
        recurring: bool | None = None,
        offset: int = 0,
        limit: int = 20,
    ) -> tuple[list[Row], int]:
        stmt = self._rows_query(organization_id)
        if assigned_to_employee_id is not None:
            assigned_filter = Task.assigned_to_employee_id == assigned_to_employee_id
            if include_unassigned_created_by is not None:
                assigned_filter = or_(
                    assigned_filter,
                    Task.assigned_to_employee_id.is_(None) & (Task.created_by_user_id == include_unassigned_created_by),
                )
            stmt = stmt.where(assigned_filter)
        if department_id is not None:
            stmt = stmt.where(
                or_(Task.department_id == department_id, Task.reporter_user_id == reporter_user_id)
                if reporter_user_id is not None else Task.department_id == department_id
            )
        if created_by_department_scope is not None:
            creator = aliased(User)
            creator_employee = aliased(Employee)
            stmt = stmt.outerjoin(creator, creator.id == Task.created_by_user_id).outerjoin(
                creator_employee, creator_employee.user_id == creator.id
            ).where(or_(
                creator.role.in_((UserRole.ADMIN, UserRole.SUPER_ADMIN)),
                (creator.role == UserRole.TEAM_LEAD) & (creator_employee.department_id == created_by_department_scope),
                Task.reporter_user_id == reporter_user_id if reporter_user_id is not None else False,
            ))
        if reports_to_user_id is not None:
            stmt = stmt.where(or_(Employee.reports_to_user_id == reports_to_user_id,
                                  (Employee.user_id == reports_to_user_id) & (Task.created_by_user_id == reports_to_user_id),
                                  Task.assigned_to_employee_id.is_(None)))
        if unassigned_only:
            # Backlog: nobody is assigned, and it is not a multi-assignee task either.
            stmt = stmt.where(Task.assigned_to_employee_id.is_(None),
                              ~select(TaskAssignment.id).where(TaskAssignment.task_id == Task.id).exists())
        if department_request_status is not None:
            stmt = stmt.where(Task.department_request_status == department_request_status)
        if statuses:
            stmt = stmt.where(Task.status.in_(list(statuses)))
        if recurring is not None:
            # Normal and Recurring lists never include inter-team workflow steps (they have their own mode).
            stmt = stmt.where(Task.recurring_source_id.is_not(None) if recurring else Task.recurring_source_id.is_(None),
                              Task.inter_team_workflow_id.is_(None))
        total = count_rows(self.db, stmt)
        rows = self.db.execute(
            stmt.order_by(Task.assigned_date.desc(), Task.created_at.desc()).offset(offset).limit(limit)
        ).all()
        return list(rows), total

    def list_project(
        self,
        organization_id: uuid.UUID,
        *,
        department_id: uuid.UUID | None,
        project_name: str,
        reports_to_user_id: uuid.UUID | None = None,
        created_by_department_scope: uuid.UUID | None = None,
        team_lead_scope: "tuple[uuid.UUID, bool] | None" = None,
        recurring: bool | None = None,
        all_projects: bool = False,
        unassigned_only: bool = False,
        latest_per_series: bool = False,
        statuses: Sequence[TaskStatus] | None = None,
        offset: int = 0,
        limit: int = 200,
    ) -> "tuple[list[Row], int]":
        """Tasks of one department+project (board view). ``department_id`` None targets the
        "No department" bucket (Task.department_id IS NULL); the department is the task's own
        snapshot, matching how the overview groups. Always organization-scoped."""
        stmt = self._rows_query(organization_id)
        if team_lead_scope is not None and department_id is not None:
            stmt = stmt.where(team_lead_board_clause(organization_id, department_id, *team_lead_scope))
        elif department_id is None:
            stmt = stmt.where(Task.department_id.is_(None))
        else:
            stmt = stmt.where(Task.department_id == department_id)
        if not all_projects:
            stmt = stmt.where(Task.project_name == (project_name or ""))
        if created_by_department_scope is not None:
            creator = aliased(User)
            creator_employee = aliased(Employee)
            stmt = stmt.outerjoin(creator, creator.id == Task.created_by_user_id).outerjoin(
                creator_employee, creator_employee.user_id == creator.id
            ).where(or_(
                creator.role.in_((UserRole.ADMIN, UserRole.SUPER_ADMIN)),
                (creator.role == UserRole.TEAM_LEAD) & (creator_employee.department_id == created_by_department_scope),
            ))
        if unassigned_only:
            # Backlog: nobody is assigned, and it is not a multi-assignee task either.
            stmt = stmt.where(Task.assigned_to_employee_id.is_(None),
                              ~select(TaskAssignment.id).where(TaskAssignment.task_id == Task.id).exists())
        if reports_to_user_id is not None:
            stmt = stmt.where(or_(Employee.reports_to_user_id == reports_to_user_id,
                                  (Employee.user_id == reports_to_user_id) & (Task.created_by_user_id == reports_to_user_id),
                                  Task.assigned_to_employee_id.is_(None)))
        if recurring is not None:
            # Normal and Recurring lists never include inter-team workflow steps (they have their own mode).
            stmt = stmt.where(Task.recurring_source_id.is_not(None) if recurring else Task.recurring_source_id.is_(None),
                              Task.inter_team_workflow_id.is_(None))
        if statuses:
            stmt = stmt.where(Task.status.in_(list(statuses)))
        if latest_per_series:
            # HRMS recurring tables: one row per schedule, its newest day among the matching ones.
            newest = (stmt.with_only_columns(Task.id).distinct(Task.recurring_source_id)
                      .order_by(Task.recurring_source_id, Task.generated_for_date.desc())).subquery()
            stmt = stmt.where(Task.id.in_(select(newest.c.id)))
        total = count_rows(self.db, stmt)
        rows = self.db.execute(
            stmt.order_by(Task.assigned_date.desc(), Task.created_at.desc()).offset(offset).limit(limit)
        ).all()
        return list(rows), total

    def list_department(
        self,
        organization_id: uuid.UUID,
        *,
        department_id: uuid.UUID | None,
        reports_to_user_id: uuid.UUID | None = None,
        created_by_department_scope: uuid.UUID | None = None,
        team_lead_scope: "tuple[uuid.UUID, bool] | None" = None,
        recurring: bool | None = None,
        statuses: Sequence[TaskStatus] | None = None,
        offset: int = 0,
        limit: int = 200,
    ) -> "tuple[list[Row], int]":
        """All of one department's tasks (across projects) for the Trello projects-as-columns
        view. ``department_id`` None targets the "No department" bucket. Organization-scoped."""
        stmt = self._rows_query(organization_id)
        if team_lead_scope is not None and department_id is not None:
            stmt = stmt.where(team_lead_board_clause(organization_id, department_id, *team_lead_scope))
        else:
            stmt = stmt.where(Task.department_id.is_(None) if department_id is None else Task.department_id == department_id)
        if created_by_department_scope is not None:
            creator = aliased(User)
            creator_employee = aliased(Employee)
            stmt = stmt.outerjoin(creator, creator.id == Task.created_by_user_id).outerjoin(
                creator_employee, creator_employee.user_id == creator.id
            ).where(or_(
                creator.role.in_((UserRole.ADMIN, UserRole.SUPER_ADMIN)),
                (creator.role == UserRole.TEAM_LEAD) & (creator_employee.department_id == created_by_department_scope),
            ))
        if reports_to_user_id is not None:
            stmt = stmt.where(or_(Employee.reports_to_user_id == reports_to_user_id,
                                  (Employee.user_id == reports_to_user_id) & (Task.created_by_user_id == reports_to_user_id),
                                  Task.assigned_to_employee_id.is_(None) & (Task.assigned_by_user_id == reports_to_user_id)))
        if recurring is not None:
            # Normal and Recurring lists never include inter-team workflow steps (they have their own mode).
            stmt = stmt.where(Task.recurring_source_id.is_not(None) if recurring else Task.recurring_source_id.is_(None),
                              Task.inter_team_workflow_id.is_(None))
        if statuses:
            stmt = stmt.where(Task.status.in_(list(statuses)))
        total = count_rows(self.db, stmt)
        rows = self.db.execute(
            stmt.order_by(Task.assigned_date.desc(), Task.created_at.desc()).offset(offset).limit(limit)
        ).all()
        return list(rows), total

    def list_where(
        self, organization_id: uuid.UUID, conditions: Sequence, *, personal_order: bool = False,
        offset: int = 0, limit: int = 500,
    ) -> "tuple[list[Row], int]":
        """Rows matching arbitrary task conditions. Personal workspaces sort by deadline (as HRMS does);
        management views sort newest first."""
        stmt = self._rows_query(organization_id).where(*conditions)
        total = count_rows(self.db, stmt)
        order = (
            (nulls_last(Task.due_date.asc()), nulls_last(Task.due_time.asc()), Task.created_at)
            if personal_order else (Task.assigned_date.desc(), Task.created_at.desc())
        )
        rows = self.db.execute(stmt.order_by(*order).offset(offset).limit(limit)).all()
        return list(rows), total

    # ---- code generation (per organization) ---------------------------------------
    def _next_number(self, organization_id: uuid.UUID, column, prefix: str) -> int:
        codes = self.db.scalars(
            select(column).where(Task.organization_id == organization_id, column.like(f"{prefix}-%"))
        ).all()
        highest = 0
        pattern = re.compile(rf"^{re.escape(prefix)}-(\d+)$")
        for code in codes:
            if code and (m := pattern.match(code)):
                highest = max(highest, int(m.group(1)))
        return highest + 1

    def next_task_code(self, organization_id: uuid.UUID, prefix: str = "NTASK") -> str:
        return f"{prefix}-{self._next_number(organization_id, Task.task_code, prefix)}"

    def next_recurring_code(self, organization_id: uuid.UUID) -> str:
        """The next RTASK-n. A new schedule may have no occurrences yet, so schedules count as well."""
        codes = self.db.scalars(select(RecurringTaskDefinition.task_code).where(
            RecurringTaskDefinition.organization_id == organization_id)).all()
        highest = max((int(code.rsplit("-", 1)[-1]) for code in codes), default=0)
        return f"RTASK-{max(highest + 1, self._next_number(organization_id, Task.task_code, 'RTASK'))}"

    def next_sub_task_code(self, organization_id: uuid.UUID, prefix: str) -> str:
        return f"{prefix}-{self._next_number(organization_id, Task.sub_task_code, prefix)}"
