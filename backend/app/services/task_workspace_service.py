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
from datetime import date
from decimal import Decimal

from sqlalchemy import ColumnElement, exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert

from app.core import clock
from app.core.exceptions import BusinessRuleError, ForbiddenError, NotFoundError
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, UserRole
from app.models.notification import NotificationEventType
from app.models.task import RECURRING_OUTCOMES, Task, TaskStatus
from app.models.task_activity import TaskActivityAction
from app.models.task_assignment import (
    AdopsFlow, AdopsFlowStatus, InterTeamCounter, InterTeamStatus, InterTeamWorkflow, TaskAssignment,
)
from app.models.user import User
from app.repositories.task_repository import cross_department_clause
from app.schemas.task import (
    AdopsFlowCreate, AdopsFlowCreateResponse, InterTeamCreate, InterTeamCreateResponse, InterTeamStepInput, TaskResponse,
)
from app.services.task_service import DEPARTMENT_SCOPES, TaskService

_IN_REVIEW = (TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED)
# Completed work is limited to tasks that passed review and were approved.
_FINISHED = (TaskStatus.COMPLETED, *RECURRING_OUTCOMES)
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
        if mode != "normal":
            self.sync_recurring()

        is_admin = self._is_admin()
        conditions: list[ColumnElement[bool]] = []
        assignment_rows_for: Employee | None = None
        external = cross_department_clause() & (Task.department_request_status == "approved")

        if is_admin:
            if scope == "department_requests":
                conditions += [Task.department_request_status == "pending", Task.assigned_to_employee_id.is_not(None),
                               Task.status.not_in(RECURRING_OUTCOMES),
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
                        Task.status.not_in(RECURRING_OUTCOMES),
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
                # A lead's own work is already shown in their personal Tasks workspace.
                # Keep department boards focused on tasks created by other leads/teams.
                conditions += [
                    Task.department_id == department_id,
                    or_(Task.created_by_user_id.is_(None), Task.created_by_user_id != self.user.id),
                ]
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
                team_tasks = (
                    (Task.assigned_to_employee_id == me.id) | Task.assigned_to_employee_id.in_(reports)
                    | team_shares | own_unassigned | (Task.reporter_user_id == self.user.id)
                )
                # Recurring schedules are managed at department level. Include all occurrences
                # from the lead's department so each TL sees work created by another TL for a
                # department member, even when that member reports to a different lead.
                if mode == "recurring":
                    team_tasks = team_tasks | (
                        Task.recurring_source_id.is_not(None) & (Task.department_id == me.department_id)
                    )
                conditions.append(team_tasks)
            else:
                # Keep unassigned tasks created by the current user in their own workspace.
                # Removing a self-assignment should move a task to Backlog, not make it disappear.
                conditions.append(
                    (Task.assigned_to_employee_id == me.id)
                    | ((Task.created_by_user_id == self.user.id) & Task.assigned_to_employee_id.is_(None))
                )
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
            # Unfinished recurring work is always today's: earlier days were closed by sync_recurring.
            conditions.append(Task.status.not_in((*_IN_REVIEW, *_FINISHED, TaskStatus.CANCELLED)))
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

        # Recurring history only grows, so it is read newest first: the row limit must never drop today's work.
        rows, _ = self.repo.list_where(self.organization_id, conditions,
                                       personal_order=not is_admin and mode != "recurring", limit=2000)
        responses = self._responses_from_rows(rows)
        if mode == "recurring" and not is_admin:
            responses.sort(key=lambda r: (r.due_date or date.max, r.created_at))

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
        sees their direct reports' work and the inter-team steps they created or report on."""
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
            steps = steps.where((InterTeamWorkflow.created_by_user_id == self.user.id)
                                | (Task.reporter_user_id == self.user.id))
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
        leads may create one; a team lead assigns their own department from a team workspace, or the chosen
        department from a department workspace."""
        self._require_interteam_creator()
        department = self._department(data.department_id)
        workflow = self._build_workflow(data.project_name, data.series, department, data.workspace_scope)
        self.db.commit()
        return self._workflow_response(workflow)

    def create_adops_flow(self, data: AdopsFlowCreate) -> AdopsFlowCreateResponse:
        """HRMS AdOps Team Flow: 1-20 projects that run side by side, then one final task that stays locked
        until every project is approved. Everything is created together or not at all."""
        self._require_interteam_creator()
        department = self._department(data.department_id)
        final = data.final_task
        final_assignee, final_allotted, final_reporter = self._check_step(
            final, department, data.workspace_scope, "the final task")
        with self.db.begin_nested():
            flow = AdopsFlow(
                organization_id=self.organization_id, flow_code=self._next_code(AdopsFlow, AdopsFlow.flow_code, "ADOPS"),
                department_id=department.id, department=department.name, created_by_user_id=self.user.id,
                status=AdopsFlowStatus.IN_PROGRESS,
            )
            self.db.add(flow)
            self.db.flush()
            workflows = []
            for index, project in enumerate(data.projects, 1):
                try:
                    workflows.append(self._build_workflow(project.project_name, project.series, department,
                                                          data.workspace_scope, flow=flow, order=index))
                except (BusinessRuleError, ForbiddenError, NotFoundError) as exc:
                    raise type(exc)(f"Project {index}: {exc.message}") from exc
            final_workflow = InterTeamWorkflow(
                organization_id=self.organization_id,
                workflow_code=self._next_code(InterTeamWorkflow, InterTeamWorkflow.workflow_code, "ITASK"),
                project_name="Final task", department_id=department.id, department=department.name,
                created_by_user_id=self.user.id, total_steps=1, current_step=1, status=InterTeamStatus.IN_PROGRESS,
                adops_flow_id=flow.id, adops_project_order=len(workflows) + 1, is_adops_final=True,
            )
            self.db.add(final_workflow)
            self.db.flush()
            final_task = self._add_step(
                final_workflow, final, final_assignee, final_allotted, final_reporter, sequence=1,
                number=self._next_step_numbers(1), project_name=flow.flow_code, department=department,
                active=False, pending=False, note=f"Final task of {flow.flow_code}",
            )
        self.db.commit()
        return AdopsFlowCreateResponse(
            adops_flow_id=flow.id, adops_code=flow.flow_code, status=flow.status,
            total_subtasks=sum(w.total_steps for w in workflows) + 1,
            projects=[self._workflow_response(w) for w in workflows],
            final_task=self._response_from_task(final_task),
        )

    def _require_interteam_creator(self) -> None:
        if not self._is_admin() and not self._is_tl():
            raise ForbiddenError("Only admins or team leads can create inter-team workflows.")

    def _check_step(
        self, item: InterTeamStepInput, department: Department, scope: str, label: str,
    ) -> tuple[Employee, Decimal, User]:
        """The assignee, allotted hours and reporter of one step, after the HRMS checks."""
        assignee = self._active_employee(item.assigned_to_employee_id)
        if not self._is_admin():
            me = self._my_employee()
            if scope in ("team", "mine"):
                own_team = assignee.id == me.id or (
                    me.department_id is not None and assignee.department_id == me.department_id)
                if not own_team or me.department_id != department.id:
                    raise ForbiddenError("Team Leads can assign team workflows only to members of their department.")
            elif scope in DEPARTMENT_SCOPES:
                if assignee.department_id != department.id:
                    raise ForbiddenError(f"Select an assignee from {department.name} for {label}.")
            else:
                raise ForbiddenError("Team Leads can create inter-team workflows from a team or department workspace.")
        allotted = (Decimal(item.allotted_hours) * 60 + Decimal(item.allotted_minutes)) / Decimal(60)
        if allotted <= 0:
            raise BusinessRuleError(f"Allotted time must be greater than zero for {label}.")
        if item.start_date and item.due_date and item.due_date < item.start_date:
            raise BusinessRuleError(f"Due date cannot be before start date for {label}.")
        return assignee, allotted.quantize(Decimal("0.01")), self._resolve_reporter(item.reporter_user_id) or self.user

    def _build_workflow(
        self, project_name: str, series: Sequence[InterTeamStepInput], department: Department, scope: str,
        *, flow: AdopsFlow | None = None, order: int | None = None,
    ) -> InterTeamWorkflow:
        """Add one workflow and its steps to the current transaction (the caller commits)."""
        checked = [(item, *self._check_step(item, department, scope, f"series {index}"))
                   for index, item in enumerate(series, 1)]
        own_department = None if self._is_admin() else self._my_employee().department_id

        def needs_approval(assignee: Employee) -> bool:
            return not self._is_admin() and assignee.department_id != own_department

        workflow = InterTeamWorkflow(
            organization_id=self.organization_id,
            workflow_code=self._next_code(InterTeamWorkflow, InterTeamWorkflow.workflow_code, "ITASK"),
            project_name=project_name,
            department_id=department.id,
            department=department.name,
            created_by_user_id=self.user.id,
            total_steps=len(checked),
            current_step=1,
            status=InterTeamStatus.WAITING_APPROVAL if needs_approval(checked[0][1]) else InterTeamStatus.IN_PROGRESS,
            adops_flow_id=flow.id if flow else None,
            adops_project_order=order,
        )
        self.db.add(workflow)
        self.db.flush()
        first_number = self._next_step_numbers(len(checked))
        steps: list[Task] = []
        for sequence, (item, assignee, allotted, reporter) in enumerate(checked, 1):
            pending = needs_approval(assignee)
            steps.append(self._add_step(
                workflow, item, assignee, allotted, reporter, sequence=sequence, number=first_number + sequence - 1,
                project_name=project_name, department=self._department(assignee.department_id) or department,
                active=sequence == 1 and not pending, pending=pending,
                note=f"Series {sequence} of {workflow.workflow_code}",
            ))
        for step in steps:
            if step.department_request_status == "pending":
                self._route_department_request(step)
        first = steps[0]
        if first.inter_team_is_active:
            self._notify(self._assignee_user_id(first), "Inter-Team Task Assigned",
                         f"Series 1 of {workflow.workflow_code} ({workflow.project_name}) is ready: {first.task_name}.",
                         NotificationEventType.TASK_ASSIGNED, f"/me/tasks?mode=interteam&tab=list&task={first.id}")
        return workflow

    def _add_step(
        self, workflow: InterTeamWorkflow, item: InterTeamStepInput, assignee: Employee, allotted: Decimal,
        reporter: User, *, sequence: int, number: int, project_name: str, department: Department,
        active: bool, pending: bool, note: str,
    ) -> Task:
        step = Task(
            organization_id=self.organization_id,
            task_code=f"{workflow.workflow_code}-S{sequence}",
            sub_task_code=f"IT-{number}",
            inter_team_workflow_id=workflow.id,
            inter_team_sequence=sequence,
            inter_team_is_active=active,
            department_id=department.id,
            department=department.name,
            project_name=project_name,
            task_name=item.task_name,
            task_details=item.task_details,
            assigned_to_employee_id=assignee.id,
            assigned_by_user_id=self.user.id,
            reporter_user_id=reporter.id,
            created_by_user_id=self.user.id,
            priority=item.priority,
            start_date=item.start_date,
            assigned_date=clock.utcnow().date(),
            due_date=item.due_date,
            due_time=item.due_time,
            allotted_time=allotted,
            status=TaskStatus.NOT_STARTED,
            department_request_status="pending" if pending else "not_requested",
        )
        self.repo.add(step)
        self._log(step, TaskActivityAction.CREATED, to_status=step.status, note=note)
        return step

    def _workflow_response(self, workflow: InterTeamWorkflow) -> InterTeamCreateResponse:
        rows, _ = self.repo.list_where(self.organization_id, [Task.inter_team_workflow_id == workflow.id])
        steps = sorted(self._responses_from_rows(rows), key=lambda r: r.inter_team_sequence or 0)
        return InterTeamCreateResponse(
            inter_team_workflow_id=workflow.id, inter_team_code=workflow.workflow_code,
            project_name=workflow.project_name, total_steps=workflow.total_steps, steps=steps,
        )

    def _lock_codes(self, name: str) -> None:
        # Serialise numbering per organization for the length of this transaction.
        self.db.execute(select(func.pg_advisory_xact_lock(
            func.hashtext(name), func.hashtext(str(self.organization_id)))))

    def _next_code(self, model: type[InterTeamWorkflow] | type[AdopsFlow], column, prefix: str) -> str:
        self._lock_codes(model.__tablename__)
        codes = self.db.scalars(select(column).where(model.organization_id == self.organization_id)).all()
        highest = max((int(code.split("-", 1)[1]) for code in codes if code.split("-", 1)[-1].isdigit()), default=0)
        return f"{prefix}-{highest + 1}"

    def _next_step_numbers(self, count: int) -> int:
        """Reserve ``count`` consecutive IT-n numbers and return the first. They are never reused."""
        last = self.db.scalar(
            insert(InterTeamCounter).values(organization_id=self.organization_id, last_number=count)
            .on_conflict_do_update(index_elements=[InterTeamCounter.organization_id],
                                   set_={"last_number": InterTeamCounter.last_number + count})
            .returning(InterTeamCounter.last_number)
        )
        return last - count + 1

    def _list_interteam(
        self, *, scope: str, bucket: str, department_id: uuid.UUID | None, project_name: str, request_status: str,
    ) -> list[TaskResponse]:
        """HRMS get_interteam_tasks: which workflows, then which of their steps, this person sees."""
        is_admin = self._is_admin()
        stmt = select(InterTeamWorkflow).where(InterTeamWorkflow.organization_id == self.organization_id)
        if project_name:
            # A project's view also shows the final task its AdOps flow leads to.
            flows = select(InterTeamWorkflow.adops_flow_id).where(
                InterTeamWorkflow.organization_id == self.organization_id,
                InterTeamWorkflow.project_name == project_name, InterTeamWorkflow.adops_flow_id.is_not(None))
            stmt = stmt.where((InterTeamWorkflow.project_name == project_name) | (
                InterTeamWorkflow.is_adops_final.is_(True) & InterTeamWorkflow.adops_flow_id.in_(flows)))
        if is_admin and department_id is not None and scope != "department_requests":
            stmt = stmt.where(InterTeamWorkflow.department_id == department_id)
        workflows = list(self.db.scalars(stmt))
        if not workflows:
            return []
        steps_by_workflow: dict[uuid.UUID, list[Task]] = {w.id: [] for w in workflows}
        for step in self.db.scalars(select(Task).where(
            Task.inter_team_workflow_id.in_(list(steps_by_workflow))).order_by(Task.inter_team_sequence)):
            steps_by_workflow[step.inter_team_workflow_id].append(step)

        # An AdOps final task follows its own rules (below): people see it while it still waits for the projects.
        finals = [w for w in workflows if w.is_adops_final]
        workflows = [w for w in workflows if not w.is_adops_final]
        me = None if is_admin else self._my_employee()
        team_ids: set[uuid.UUID] = set()
        creator_departments: dict[uuid.UUID, uuid.UUID | str | None] = {}

        def creator_department(workflow: InterTeamWorkflow) -> uuid.UUID | str | None:
            if workflow.id not in creator_departments:
                role, dept = self._creator_info(workflow.created_by_user_id)
                creator_departments[workflow.id] = dept if role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT, UserRole.TEAM_LEAD) else "admin"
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
                # HRMS: an inter-team "team" is everyone active in the lead's own department.
                team_ids = {me.id}
                if me.department_id is not None:
                    team_ids |= set(self.db.scalars(select(Employee.id).where(
                        Employee.organization_id == self.organization_id,
                        Employee.department_id == me.department_id,
                        Employee.employment_status == EmploymentStatus.ACTIVE)))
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

        def keep_final(workflow: InterTeamWorkflow, task: Task) -> bool:
            mine = workflow.created_by_user_id == self.user.id
            if scope == "department_requests" or bucket == "rejected_requests":
                return False
            if not is_admin:
                visible = {
                    "team": mine or task.assigned_to_employee_id in team_ids,
                    "department_mine": mine and workflow.department_id == department_id,
                }.get(scope, task.assigned_to_employee_id == me.id)
                if not visible or (bucket == "review" and not mine and task.reporter_user_id != self.user.id):
                    return False
            if bucket in ("review", "submitted"):
                return task.status in _IN_REVIEW
            if bucket in ("completed", "approved_requests"):
                return task.status == TaskStatus.COMPLETED
            return task.status not in (TaskStatus.COMPLETED, TaskStatus.CANCELLED)

        step_ids = [s.id for w in workflows for s in steps_by_workflow[w.id] if keep(s)]
        step_ids += [t.id for w in finals for t in steps_by_workflow[w.id] if keep_final(w, t)]
        if not step_ids:
            return []
        rows, _ = self.repo.list_where(self.organization_id, [Task.id.in_(step_ids)], limit=2000)
        order = {step_id: index for index, step_id in enumerate(step_ids)}
        return sorted(self._responses_from_rows(rows), key=lambda r: order[r.id])
