"""HRMS task workspaces: one listing with HRMS scopes, buckets and modes, and inter-team workflow creation.

Scopes (HRMS ``scope``):
  mine             the signed-in person's own workload
  team             a team lead's own work and their direct reports' work
  department       everything in one department (team leads)
  department_mine  a team lead's own requests to another department (with approved/rejected outcomes)
  department_requests  pending requests routed to this team lead (admins: all pending requests)

Buckets (HRMS tabs): all, active, submitted, review, completed, backlog, external.
Modes: normal, recurring, interteam, all.
"""

import uuid
from collections.abc import Sequence
from decimal import Decimal

from sqlalchemy import ColumnElement, exists, func, select

from app.core import clock
from app.core.exceptions import BusinessRuleError, ForbiddenError
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.notification import NotificationEventType
from app.models.task import RecurringTaskDefinition, Task, TaskStatus
from app.models.task_activity import TaskActivityAction
from app.models.task_assignment import InterTeamStatus, InterTeamWorkflow, TaskAssignment
from app.repositories.task_repository import cross_department_clause
from app.schemas.task import InterTeamCreate, InterTeamCreateResponse, TaskResponse
from app.services.task_service import DEPARTMENT_SCOPES, TaskService

_IN_REVIEW = (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED)
_READY = (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED, TaskStatus.COMPLETED)

SCOPES = ("mine", "team", "department", "department_mine", "department_requests")
BUCKETS = ("all", "active", "submitted", "review", "completed", "backlog", "external",
           "approved_requests", "rejected_requests")
MODES = ("normal", "recurring", "interteam", "all")


class TaskWorkspaceService(TaskService):
    # ---- the workspace listing ----------------------------------------------------------
    def list_workspace(
        self,
        *,
        scope: str = "mine",
        bucket: str = "all",
        mode: str = "all",
        department_id: uuid.UUID | None = None,
        project_name: str = "",
        outcome_status: str = "",
        request_status: str = "pending",
    ) -> list[TaskResponse]:
        if mode == "interteam":
            return self._list_interteam(scope=scope, bucket=bucket, department_id=department_id,
                                        project_name=project_name, request_status=request_status)
        if mode == "recurring":
            self._generate_all_recurring()

        is_admin = self._is_admin()
        conditions: list[ColumnElement[bool]] = []
        assignment_rows_for: Employee | None = None
        external = cross_department_clause() & (Task.department_request_status == "approved")

        if is_admin:
            if scope == "department_requests":
                conditions += [Task.department_request_status == "pending", Task.assigned_to_employee_id.is_not(None),
                               cross_department_clause()]
            elif scope == "department_mine":
                raise ForbiddenError("This task scope is only available to team leads.")
            elif scope == "department" or (department_id is not None and scope in ("mine", "team")):
                conditions.append(Task.department_id == department_id if department_id else Task.department_id.is_(None))
        else:
            me = self._my_employee()
            if scope == "department_requests":
                self._require_tl()
                if department_id != me.department_id:
                    raise ForbiddenError("You can only view requests for your department.")
                if request_status == "pending":
                    self.route_pending_department_requests(me.department_id)
                    self.db.commit()
                    conditions += [
                        Task.department_id == me.department_id, Task.department_request_status == "pending",
                        Task.department_request_recipient_employee_id == me.id,
                        Task.assigned_to_employee_id.is_not(None), cross_department_clause(),
                    ]
                elif request_status == "rejected":
                    conditions += [Task.department_request_status == "rejected",
                                   Task.created_by_user_id == self.user.id, cross_department_clause()]
                else:
                    raise BusinessRuleError("Request status must be pending or rejected.")
            elif scope == "department":
                self._require_tl()
                if department_id is None:
                    raise BusinessRuleError("Department is required.")
                conditions.append(Task.department_id == department_id)
            elif scope == "department_mine":
                self._require_tl()
                if department_id is None:
                    raise BusinessRuleError("Department is required.")
                conditions += [Task.department_id == department_id, Task.created_by_user_id == self.user.id]
                if outcome_status:
                    if outcome_status not in ("approved", "rejected"):
                        raise BusinessRuleError("Outcome status must be approved or rejected.")
                    conditions += [Task.department_request_status == outcome_status, cross_department_clause()]
                else:
                    conditions.append(Task.department_request_status != "rejected")
            elif scope == "team":
                self._require_tl()
                reports = select(Employee.id).where(Employee.reports_to_user_id == self.user.id,
                                                    Employee.employment_status == EmploymentStatus.ACTIVE)
                team_shares = exists().where(TaskAssignment.task_id == Task.id,
                                             (TaskAssignment.employee_id == me.id) | TaskAssignment.employee_id.in_(reports))
                own_unassigned = (Task.created_by_user_id == self.user.id) & Task.assigned_to_employee_id.is_(None)
                if department_id is not None:
                    own_unassigned = own_unassigned & (Task.department_id == department_id)
                # HRMS: work the lead is the reporter of also reaches them, wherever it sits.
                conditions.append(
                    (Task.assigned_to_employee_id == me.id) | Task.assigned_to_employee_id.in_(reports)
                    | team_shares | own_unassigned | (Task.reporter_user_id == self.user.id)
                )
            else:
                conditions.append(Task.assigned_to_employee_id == me.id)
                assignment_rows_for = me
            if scope not in ("department_requests", "department_mine") and bucket != "external":
                # A cross-department task joins a workload only once approved; rejected ones only show
                # in the requester's outcomes.
                conditions.append(~(cross_department_clause() & Task.department_request_status.in_(("pending", "rejected"))))

        if project_name:
            conditions.append(Task.project_name == ("" if project_name == "General Tasks" else project_name))
        conditions.append(Task.inter_team_workflow_id.is_(None))
        if mode == "normal":
            conditions.append(Task.recurring_source_id.is_(None))
        elif mode == "recurring":
            conditions.append(Task.recurring_source_id.is_not(None))

        has_shares = exists().where(TaskAssignment.task_id == Task.id)
        if bucket == "active":
            conditions.append(Task.status.not_in((*_IN_REVIEW, TaskStatus.COMPLETED, TaskStatus.CANCELLED)))
        elif bucket == "submitted":
            if is_admin:
                raise ForbiddenError("Admins should use the review queue.")
            conditions.append(Task.status.in_(_IN_REVIEW))
        elif bucket == "review":
            if not is_admin and scope != "team":
                raise ForbiddenError("Only admins and team leads can access the review queue.")
            conditions.append(Task.status.in_(_IN_REVIEW) | has_shares)
        elif bucket == "completed":
            conditions.append(Task.status == TaskStatus.COMPLETED)
        elif bucket == "backlog":
            conditions += [Task.assigned_to_employee_id.is_(None), ~has_shares]
        elif bucket == "external":
            conditions.append(external)

        if bucket != "external":
            if scope == "department_mine" and not outcome_status:
                # The requester keeps a pending request on their board; once approved it moves to the
                # assignee's External tab.
                conditions.append(~external)
            elif scope not in ("department_requests", "department_mine"):
                conditions.append(~external)

        rows, _ = self.repo.list_where(self.organization_id, conditions, personal_order=not is_admin, limit=2000)
        responses = self._responses_from_rows(rows)

        if bucket in ("review", "completed"):
            result: list[TaskResponse] = []
            for response in responses:
                if response.assignees:
                    if bucket == "completed":
                        result += [self.assignment_row(response, a) for a in response.assignees
                                   if a.status == TaskStatus.COMPLETED]
                    elif all(a.status in _READY for a in response.assignees):
                        # A shared task reaches review only once every person is ready.
                        result += [self.assignment_row(response, a) for a in response.assignees
                                   if a.status in _IN_REVIEW]
                elif response.status in _IN_REVIEW and bucket == "review":
                    result.append(response)
                elif response.status == TaskStatus.COMPLETED and bucket == "completed":
                    result.append(response)
            if bucket == "review" and is_admin is False and scope == "team":
                result = [r for r in result if self._reviewable_by_me(r)]
            return result

        if assignment_rows_for is not None and mode != "recurring" and bucket not in ("external", "backlog"):
            responses += self._assignment_rows_for_bucket(assignment_rows_for, bucket, project_name)
            responses.sort(key=lambda r: (r.due_date is None, r.due_date or clock.utcnow().date(),
                                          r.due_time is None, str(r.due_time or ""), r.created_at))
        return responses

    def review_queue(self) -> list[TaskResponse]:
        """Everything waiting on this reviewer (HRMS review_tasks): admins see all submitted work; a team lead
        sees their direct reports' work and the inter-team workflows they created."""
        if self._is_admin():
            rows = self.list_workspace(scope="mine", bucket="review", mode="all")
        elif self._is_tl():
            rows = self.list_workspace(scope="team", bucket="review", mode="all")
        else:
            rows = []
        steps = select(Task.id).join(InterTeamWorkflow, InterTeamWorkflow.id == Task.inter_team_workflow_id).where(
            Task.organization_id == self.organization_id,
            InterTeamWorkflow.status == InterTeamStatus.SUBMITTED,
            Task.status.in_(_IN_REVIEW),
        )
        if not self._is_admin():
            steps = steps.where(InterTeamWorkflow.created_by_user_id == self.user.id)
        step_rows, _ = self.repo.list_where(self.organization_id, [Task.id.in_(steps)], limit=2000)
        ordered = sorted(self._responses_from_rows(step_rows),
                         key=lambda r: (str(r.inter_team_workflow_id), r.inter_team_sequence or 0))
        return rows + ordered

    # ---- helpers --------------------------------------------------------------------------
    def _require_tl(self) -> None:
        if not self._is_tl():
            raise ForbiddenError("Team Lead access is required.")

    def _reviewable_by_me(self, response: TaskResponse) -> bool:
        task = self.db.get(Task, response.id)
        assignment = self.db.get(TaskAssignment, response.assignment_id) if response.assignment_id else None
        return task is not None and self._tl_can_review(task, assignment)

    def _generate_all_recurring(self) -> None:
        rules = self.db.scalars(select(RecurringTaskDefinition).where(
            RecurringTaskDefinition.organization_id == self.organization_id,
            RecurringTaskDefinition.is_active.is_(True),
        )).all()
        for rule in rules:
            self._generate_recurring(rule)
        if rules:
            self.db.commit()

    def _assignment_rows_for_bucket(self, employee: Employee, bucket: str, project_name: str) -> list[TaskResponse]:
        statuses: Sequence[TaskStatus] | None = {
            "active": (TaskStatus.NOT_STARTED, TaskStatus.IN_PROGRESS, TaskStatus.PAUSED, TaskStatus.REWORK_NEEDED),
            "submitted": _IN_REVIEW,
            "completed": (TaskStatus.COMPLETED,),
        }.get(bucket)
        rows = self._my_assignment_rows(employee, statuses)
        if project_name:
            wanted = "" if project_name == "General Tasks" else project_name
            rows = [r for r in rows if r.project_name == wanted]
        return rows

    # ---- inter-team -------------------------------------------------------------------------
    def create_interteam(self, data: InterTeamCreate) -> InterTeamCreateResponse:
        """Create an ordered workflow (1-20 series) whose steps are tasks. Only admins, managers and team
        leads may create one; a team lead assigns their team from a team workspace, or anyone in the chosen
        department from a department workspace."""
        is_admin = self._is_admin()
        if not is_admin and not self._is_tl():
            raise ForbiddenError("Only admins or team leads can create inter-team workflows.")
        department = self._department(data.department_id)
        me = None if is_admin else self._my_employee()
        normalized = []
        for index, item in enumerate(data.series, 1):
            assignee = self._active_employee(item.assigned_to_employee_id)
            if not is_admin:
                if data.workspace_scope in ("team", "mine"):
                    own_team = assignee.id == me.id or assignee.reports_to_user_id == self.user.id
                    if not own_team or me.department_id != department.id:
                        raise ForbiddenError("Team Leads can assign team workflows only to themselves or their department members.")
                elif data.workspace_scope in DEPARTMENT_SCOPES:
                    if assignee.department_id != department.id:
                        raise ForbiddenError(f"Select an assignee from {department.name} for series {index}.")
                else:
                    raise ForbiddenError("Team Leads can create inter-team workflows from a team or department workspace.")
            allotted = (Decimal(item.allotted_hours) * 60 + Decimal(item.allotted_minutes)) / Decimal(60)
            if allotted <= 0:
                raise BusinessRuleError(f"Allotted time must be greater than zero for series {index}.")
            if item.start_date and item.due_date and item.due_date < item.start_date:
                raise BusinessRuleError(f"Due date cannot be before start date for series {index}.")
            reporter = self._resolve_reporter(item.reporter_user_id)
            normalized.append((item, assignee, allotted.quantize(Decimal("0.01")), reporter))

        def needs_approval(assignee: Employee) -> bool:
            return not is_admin and assignee.department_id != me.department_id

        workflow = InterTeamWorkflow(
            organization_id=self.organization_id,
            workflow_code=self._next_workflow_code(),
            project_name=data.project_name,
            department_id=department.id,
            department=department.name,
            created_by_user_id=self.user.id,
            total_steps=len(normalized),
            current_step=1,
            status=InterTeamStatus.WAITING_APPROVAL if needs_approval(normalized[0][1]) else InterTeamStatus.IN_PROGRESS,
        )
        self.db.add(workflow)
        self.db.flush()
        today = clock.utcnow().date()
        steps: list[Task] = []
        for sequence, (item, assignee, allotted, reporter) in enumerate(normalized, 1):
            step_department = self._department(assignee.department_id) or department
            pending = needs_approval(assignee)
            step = Task(
                organization_id=self.organization_id,
                task_code=f"{workflow.workflow_code}-S{sequence}",
                sub_task_code=f"IT-{sequence}",
                inter_team_workflow_id=workflow.id,
                inter_team_sequence=sequence,
                inter_team_is_active=sequence == 1 and not pending,
                department_id=step_department.id,
                department=step_department.name,
                project_name=data.project_name,
                task_name=item.task_name,
                task_details=item.task_details,
                assigned_to_employee_id=assignee.id,
                assigned_by_user_id=self.user.id,
                reporter_user_id=reporter.id if reporter else self.user.id,
                created_by_user_id=self.user.id,
                priority=item.priority,
                start_date=item.start_date,
                assigned_date=today,
                due_date=item.due_date,
                due_time=item.due_time,
                allotted_time=allotted,
                status=TaskStatus.NOT_STARTED,
                department_request_status="pending" if pending else "not_requested",
            )
            self.repo.add(step)
            steps.append(step)
            self._log(step, TaskActivityAction.CREATED, to_status=step.status,
                      note=f"Series {sequence} of {workflow.workflow_code}")
        for step in steps:
            if step.department_request_status == "pending":
                self._route_department_request(step)
        first = steps[0]
        if first.inter_team_is_active:
            worker = self.db.get(Employee, first.assigned_to_employee_id)
            self._notify(worker.user_id if worker else None, "Inter-Team Task Assigned",
                         f"Series 1 of {workflow.workflow_code} ({workflow.project_name}) is ready: {first.task_name}.",
                         NotificationEventType.TASK_ASSIGNED, f"/me/tasks?mode=interteam&tab=list&task={first.id}")
        self.db.commit()
        rows, _ = self.repo.list_where(self.organization_id, [Task.inter_team_workflow_id == workflow.id])
        responses = sorted(self._responses_from_rows(rows), key=lambda r: r.inter_team_sequence or 0)
        return InterTeamCreateResponse(
            inter_team_workflow_id=workflow.id, inter_team_code=workflow.workflow_code,
            project_name=workflow.project_name, total_steps=workflow.total_steps, steps=responses,
        )

    def _next_workflow_code(self) -> str:
        # Serialise numbering per organization for the length of this transaction.
        self.db.execute(select(func.pg_advisory_xact_lock(
            func.hashtext("inter_team_workflows"), func.hashtext(str(self.organization_id)))))
        codes = self.db.scalars(select(InterTeamWorkflow.workflow_code).where(
            InterTeamWorkflow.organization_id == self.organization_id)).all()
        highest = max((int(code.split("-", 1)[1]) for code in codes if code.split("-", 1)[-1].isdigit()), default=0)
        return f"ITASK-{highest + 1}"

    def _list_interteam(
        self, *, scope: str, bucket: str, department_id: uuid.UUID | None, project_name: str, request_status: str,
    ) -> list[TaskResponse]:
        """HRMS get_interteam_tasks: which workflows, then which of their steps, this person sees."""
        is_admin = self._is_admin()
        stmt = select(InterTeamWorkflow).where(InterTeamWorkflow.organization_id == self.organization_id)
        if project_name:
            stmt = stmt.where(InterTeamWorkflow.project_name == project_name)
        if is_admin and department_id is not None and scope != "department_requests":
            stmt = stmt.where(InterTeamWorkflow.department_id == department_id)
        workflows = list(self.db.scalars(stmt))
        if not workflows:
            return []
        steps_by_workflow: dict[uuid.UUID, list[Task]] = {w.id: [] for w in workflows}
        for step in self.db.scalars(select(Task).where(
            Task.inter_team_workflow_id.in_(list(steps_by_workflow))).order_by(Task.inter_team_sequence)):
            steps_by_workflow[step.inter_team_workflow_id].append(step)

        me = None if is_admin else self._my_employee()
        team_ids: set[uuid.UUID] = set()
        creator_departments: dict[uuid.UUID, uuid.UUID | str | None] = {}

        def creator_department(workflow: InterTeamWorkflow) -> uuid.UUID | str | None:
            if workflow.id not in creator_departments:
                role, dept = self._creator_info(workflow.created_by_user_id)
                creator_departments[workflow.id] = dept if role in (UserRole.EMPLOYEE, UserRole.TEAM_LEAD) else "admin"
            return creator_departments[workflow.id]

        def is_request(step: Task, workflow: InterTeamWorkflow) -> bool:
            dept = creator_department(workflow)
            return dept != "admin" and step.department_id != dept

        if not is_admin:
            if scope == "department_requests":
                self._require_tl()
                if department_id != me.department_id:
                    raise ForbiddenError("You can only view requests for your department.")
                if request_status == "pending":
                    self.route_pending_department_requests(me.department_id)
                    self.db.commit()
                    workflows = [w for w in workflows if any(
                        s.department_request_status == "pending" and s.department_request_recipient_employee_id == me.id
                        for s in steps_by_workflow[w.id])]
                elif request_status == "rejected":
                    workflows = [w for w in workflows if w.created_by_user_id == self.user.id and any(
                        s.department_request_status == "rejected" for s in steps_by_workflow[w.id])]
                else:
                    raise BusinessRuleError("Request status must be pending or rejected.")
            elif scope == "department_mine":
                self._require_tl()
                if department_id is None:
                    raise ForbiddenError("Team Lead access and a department are required.")
                workflows = [w for w in workflows if w.department_id == department_id and w.created_by_user_id == self.user.id]
                if bucket in ("approved_requests", "rejected_requests"):
                    wanted = bucket.split("_", 1)[0]
                    workflows = [w for w in workflows if any(
                        s.department_request_status == wanted for s in steps_by_workflow[w.id])]
            elif scope == "team":
                self._require_tl()
                team_ids = set(self.db.scalars(select(Employee.id).where(
                    Employee.reports_to_user_id == self.user.id,
                    Employee.employment_status == EmploymentStatus.ACTIVE)))
                team_ids.add(me.id)
                workflows = [w for w in workflows if any(s.assigned_to_employee_id in team_ids for s in steps_by_workflow[w.id])]
            else:
                active_only = bucket not in ("submitted", "completed")
                workflows = [w for w in workflows if any(
                    s.assigned_to_employee_id == me.id and (s.inter_team_is_active or not active_only)
                    for s in steps_by_workflow[w.id])]
        elif scope == "department_requests":
            workflows = [w for w in workflows if any(
                s.department_request_status == "pending" and s.assigned_to_employee_id and is_request(s, w)
                for s in steps_by_workflow[w.id])]

        def has_status(workflow: InterTeamWorkflow, statuses) -> bool:
            return any(s.status in statuses for s in steps_by_workflow[workflow.id])

        if bucket == "review":
            workflows = [w for w in workflows if w.status == InterTeamStatus.SUBMITTED]
        elif bucket == "completed" and (is_admin or scope in ("department_mine", "department_requests")):
            workflows = [w for w in workflows if w.status == InterTeamStatus.COMPLETED]
        elif bucket == "completed" and scope == "team" and not is_admin:
            workflows = [w for w in workflows if w.created_by_user_id != self.user.id or w.status == InterTeamStatus.COMPLETED]
        elif bucket == "submitted":
            workflows = [w for w in workflows if has_status(w, _IN_REVIEW)]
        elif bucket == "completed":
            workflows = [w for w in workflows if has_status(w, (TaskStatus.COMPLETED,))]
        elif scope not in ("department_mine", "department_requests"):
            workflows = [w for w in workflows if w.status not in (
                InterTeamStatus.SUBMITTED, InterTeamStatus.COMPLETED, InterTeamStatus.REJECTED)]

        def keep(step: Task) -> bool:
            if scope == "department_requests":
                if request_status == "pending":
                    return step.department_request_status == "pending" and (
                        is_admin or step.department_request_recipient_employee_id == me.id)
                return step.department_request_status == "rejected"
            if bucket in ("approved_requests", "rejected_requests"):
                return step.department_request_status == bucket.split("_", 1)[0]
            if bucket in ("review", "submitted") and step.status not in _IN_REVIEW:
                return False
            if bucket == "completed" and step.status != TaskStatus.COMPLETED:
                return False
            if not is_admin and scope == "team":
                return step.assigned_to_employee_id in team_ids
            if not is_admin and scope != "department_mine":
                if step.assigned_to_employee_id != me.id:
                    return False
                if bucket not in ("review", "submitted", "completed"):
                    return step.inter_team_is_active
            return True

        step_ids = [s.id for w in workflows for s in steps_by_workflow[w.id] if keep(s)]
        if not step_ids:
            return []
        rows, _ = self.repo.list_where(self.organization_id, [Task.id.in_(step_ids)], limit=2000)
        order = {step_id: index for index, step_id in enumerate(step_ids)}
        return sorted(self._responses_from_rows(rows), key=lambda r: order[r.id])
