"""State transitions for ordered inter-team workflows (ITASK-n), ported from HRMS ``tasks/interteam.py``.

Every step is an ordinary ``Task`` row. Exactly one step is active at a time. Submitting a step hands
the work to the next unfinished step (or waits for that step's department approval); once every step
is submitted the creator reviews them, and a rework sends just that step back to its assignee.
"""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.task import Task, TaskStatus
from app.models.task_assignment import AdopsFlow, AdopsFlowStatus, InterTeamStatus, InterTeamWorkflow

READY_STATES = {TaskStatus.SUBMITTED, TaskStatus.RESUBMITTED, TaskStatus.COMPLETED}


def _locked(db: Session, workflow_id: uuid.UUID) -> tuple[InterTeamWorkflow, list[Task]]:
    workflow = db.scalar(select(InterTeamWorkflow).where(InterTeamWorkflow.id == workflow_id).with_for_update())
    steps = list(db.scalars(
        select(Task).where(Task.inter_team_workflow_id == workflow_id)
        .order_by(Task.inter_team_sequence).with_for_update()
    ))
    return workflow, steps


def step_blocked(db: Session, task: Task) -> bool:
    """True when this step may not be worked on yet (not the active step, or the workflow is finished)."""
    if task.inter_team_workflow_id is None:
        return False
    workflow = db.get(InterTeamWorkflow, task.inter_team_workflow_id)
    return (
        not task.inter_team_is_active
        or (workflow is not None and workflow.status == InterTeamStatus.COMPLETED)
        or task.status == TaskStatus.COMPLETED
    )


def step_submitted(db: Session, task: Task) -> InterTeamWorkflow:
    workflow, steps = _locked(db, task.inter_team_workflow_id)
    if workflow.status == InterTeamStatus.COMPLETED:
        return workflow
    next_step = next(
        (s for s in steps if s.inter_team_sequence > task.inter_team_sequence and s.status not in READY_STATES),
        None,
    )
    for step in steps:
        step.inter_team_is_active = bool(
            next_step is not None and step.id == next_step.id and next_step.department_request_status != "pending"
        )
    if next_step is not None:
        workflow.current_step = next_step.inter_team_sequence
        workflow.status = (
            InterTeamStatus.WAITING_APPROVAL if next_step.department_request_status == "pending"
            else InterTeamStatus.IN_PROGRESS
        )
    elif all(s.status in READY_STATES for s in steps):
        workflow.current_step = workflow.total_steps
        workflow.status = InterTeamStatus.SUBMITTED
    else:
        # A resubmitted step can have finished steps before and after it: reopen the first unfinished one.
        pending = next((s for s in steps if s.status not in READY_STATES), None)
        if pending is not None:
            pending.inter_team_is_active = True
            workflow.current_step = pending.inter_team_sequence
            workflow.status = InterTeamStatus.IN_PROGRESS
        else:
            workflow.status = InterTeamStatus.SUBMITTED
    db.flush()
    return workflow


def department_request_approved(db: Session, task: Task) -> bool:
    """Activate an approved step when it is the step the workflow is waiting on."""
    workflow, steps = _locked(db, task.inter_team_workflow_id)
    if (
        workflow.status == InterTeamStatus.WAITING_APPROVAL
        and workflow.current_step == task.inter_team_sequence
        and task.department_request_status == "approved"
    ):
        for step in steps:
            step.inter_team_is_active = step.id == task.id
        workflow.status = InterTeamStatus.IN_PROGRESS
        db.flush()
        return True
    return False


def department_request_rejected(db: Session, task: Task) -> None:
    workflow, steps = _locked(db, task.inter_team_workflow_id)
    for step in steps:
        step.inter_team_is_active = False
    workflow.status = InterTeamStatus.REJECTED
    db.flush()


def step_sent_to_rework(db: Session, task: Task) -> InterTeamWorkflow:
    workflow, steps = _locked(db, task.inter_team_workflow_id)
    workflow.status = InterTeamStatus.REWORK_NEEDED
    workflow.current_step = task.inter_team_sequence
    for step in steps:
        step.inter_team_is_active = step.id == task.id
    db.flush()
    return workflow


def step_approved(db: Session, task: Task) -> Task | None:
    """Record an approved step. Returns the AdOps final task when this approval unlocks it."""
    workflow, steps = _locked(db, task.inter_team_workflow_id)
    if any(s.status != TaskStatus.COMPLETED for s in steps):
        workflow.status = InterTeamStatus.SUBMITTED
    else:
        workflow.status = InterTeamStatus.COMPLETED
        for step in steps:
            step.inter_team_is_active = False
    db.flush()
    if workflow.status != InterTeamStatus.COMPLETED or workflow.adops_flow_id is None:
        return None
    return _advance_adops_flow(db, workflow)


def _advance_adops_flow(db: Session, workflow: InterTeamWorkflow) -> Task | None:
    """A finished project may unlock its flow's final task; a finished final task completes the flow."""
    # The lock makes two projects approved at the same moment take turns, so the last one sees the other.
    flow = db.scalar(select(AdopsFlow).where(AdopsFlow.id == workflow.adops_flow_id).with_for_update())
    if workflow.is_adops_final:
        flow.status = AdopsFlowStatus.COMPLETED
        db.flush()
        return None
    unfinished = db.scalar(select(InterTeamWorkflow.id).where(
        InterTeamWorkflow.adops_flow_id == flow.id,
        InterTeamWorkflow.is_adops_final.is_(False),
        InterTeamWorkflow.status != InterTeamStatus.COMPLETED,
    ).limit(1))
    if unfinished is not None:
        return None
    flow.status = AdopsFlowStatus.FINAL_READY
    final_task = db.scalar(
        select(Task).join(InterTeamWorkflow, InterTeamWorkflow.id == Task.inter_team_workflow_id)
        .where(InterTeamWorkflow.adops_flow_id == flow.id, InterTeamWorkflow.is_adops_final.is_(True))
    )
    if final_task is not None:
        final_task.inter_team_is_active = True
    db.flush()
    return final_task
