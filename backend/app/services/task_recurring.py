"""HRMS recurring lifecycle: what happens to a recurring occurrence once its day has passed.

Each occurrence belongs to one day of the organization. When that day ends:
  * a running timer or open pause stops at that day's midnight, so no time is counted for the days after;
  * work that was started but not submitted becomes EXPIRED;
  * an occurrence nobody touched becomes MISSED;
  * submitted, completed, rejected and cancelled occurrences stay as they are.
There is no scheduler: this runs whenever recurring work is read (see ``TaskService.sync_recurring``).
"""

import uuid
from datetime import date, datetime, time, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.task import Task, TaskStatus
from app.models.task_timer import TimerSession
from app.repositories.attendance_repository import AttendanceRepository
from app.repositories.task_timer_repository import TaskTimerRepository
from app.services import attendance_rules as rules_lib

_UNFINISHED = (
    TaskStatus.NOT_STARTED, TaskStatus.IN_PROGRESS, TaskStatus.PAUSED, TaskStatus.REWORK_NEEDED, TaskStatus.ON_HOLD,
)


def lock_recurring(db: Session, organization_id: uuid.UUID) -> None:
    """One change to an organization's recurring occurrences at a time; released when the transaction ends."""
    db.execute(select(func.pg_advisory_xact_lock(
        func.hashtext("recurring_tasks"), func.hashtext(str(organization_id)))))


def _past(organization_id: uuid.UUID, today: date) -> tuple:
    return (Task.organization_id == organization_id, Task.recurring_source_id.is_not(None),
            Task.generated_for_date < today, Task.status.in_(_UNFINISHED))


def has_past_occurrences(db: Session, organization_id: uuid.UUID, today: date) -> bool:
    return db.scalar(select(Task.id).where(*_past(organization_id, today)).limit(1)) is not None


def finish_past_occurrences(db: Session, organization_id: uuid.UUID, today: date) -> None:
    """Close every unfinished occurrence dated before ``today`` (the organization's day). The caller commits."""
    db.flush()
    tasks = db.scalars(
        select(Task).where(*_past(organization_id, today)).with_for_update().execution_options(populate_existing=True)
    ).all()
    if not tasks:
        return
    tz = rules_lib.rules_from_settings(AttendanceRepository(db).get_settings(organization_id)).tz
    timer = TaskTimerRepository(db)
    worked = set(db.scalars(select(TimerSession.task_id).where(
        TimerSession.organization_id == organization_id, TimerSession.task_id.in_([t.id for t in tasks]))))
    for task in tasks:
        if task.id in worked:
            _stop_clock(db, timer, task, tz)
        touched = task.id in worked or (task.total_time_taken or 0) > 0 or task.submitted_date is not None
        task.status = TaskStatus.MISSED if task.status == TaskStatus.NOT_STARTED and not touched else TaskStatus.EXPIRED
        task.status_before_hold = None
    db.flush()


def _stop_clock(db: Session, timer: TaskTimerRepository, task: Task, tz) -> None:
    """End open sessions and pauses at the occurrence's own midnight, or at their start if they began later."""
    midnight = datetime.combine(task.generated_for_date + timedelta(days=1), time.min, tzinfo=tz).astimezone(timezone.utc)
    pause = timer.open_pause_for_task(task.organization_id, task.id)
    session = timer.open_session_for_task(task.organization_id, task.id)
    if session is not None:
        timer.close_open_sessions_for_task(task.organization_id, task.id, max(midnight, session.start_time))
    if pause is not None:
        timer.close_open_pauses_for_task(task.organization_id, task.id, max(midnight, pause.start_time))
    if session is not None:
        seconds = timer.sum_closed_seconds(task.organization_id, task.id)
        task.total_time_taken = (Decimal(seconds) / 3600).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        task.remaining_or_over_time = (
            task.allotted_time - task.total_time_taken if task.allotted_time is not None else Decimal("0")
        )
