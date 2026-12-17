"""State transitions for ordered inter-team workflows (ITASK-n), ported from HRMS ``tasks/interteam.py``.

Every step is an ordinary ``Task`` row. Exactly one step is active at a time. Submitting a step hands
the work to the next unfinished step (or waits for that step's department approval); once every step
is submitted the creator reviews them, and a rework sends just that step back to its assignee.
"""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.task import Task, TaskStatus
from app.models.task_assignment import InterTeamStatus, InterTeamWorkflow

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


def step_approved(db: Session, task: Task) -> InterTeamWorkflow:
    workflow, steps = _locked(db, task.inter_team_workflow_id)
    if any(s.status != TaskStatus.COMPLETED for s in steps):
        workflow.status = InterTeamStatus.SUBMITTED
    else:
        workflow.status = InterTeamStatus.COMPLETED
        for step in steps:
            step.inter_team_is_active = False
    db.flush()
    return workflow
