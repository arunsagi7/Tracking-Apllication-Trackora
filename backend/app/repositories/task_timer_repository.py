import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.task_timer import TaskPauseLog, TimerSession


class TaskTimerRepository:
    """Timer sessions and pause logs, always scoped by organization_id (tenant isolation)."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def add(self, obj: TimerSession | TaskPauseLog) -> None:
        self.db.add(obj)
        self.db.flush()

    # ---- active-session lookups -----------------------------------------------------
    def get_session(self, organization_id: uuid.UUID, session_id: uuid.UUID) -> TimerSession | None:
        return self.db.scalar(
            select(TimerSession).where(
                TimerSession.organization_id == organization_id, TimerSession.id == session_id
            )
        )

    def open_session_for_task(
        self, organization_id: uuid.UUID, task_id: uuid.UUID, *, employee_id: uuid.UUID | None = None
    ) -> TimerSession | None:
        """The task's running session; with ``employee_id``, only that person's (shared tasks)."""
        stmt = select(TimerSession).where(
            TimerSession.organization_id == organization_id,
            TimerSession.task_id == task_id,
            TimerSession.end_time.is_(None),
        )
        if employee_id is not None:
            stmt = stmt.where(TimerSession.employee_id == employee_id)
        return self.db.scalar(stmt)

    def open_pause_for_task(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> TaskPauseLog | None:
        return self.db.scalar(
            select(TaskPauseLog).where(
                TaskPauseLog.organization_id == organization_id,
                TaskPauseLog.task_id == task_id,
                TaskPauseLog.end_time.is_(None),
            )
        )

    def open_pause_for_employee(self, organization_id: uuid.UUID, employee_id: uuid.UUID) -> TaskPauseLog | None:
        """The employee's currently open pause (task on break / paused), if any."""
        return self.db.scalar(
            select(TaskPauseLog).where(
                TaskPauseLog.organization_id == organization_id,
                TaskPauseLog.employee_id == employee_id,
                TaskPauseLog.end_time.is_(None),
            )
        )

    def open_session_for_employee(
        self, organization_id: uuid.UUID, employee_id: uuid.UUID, *, exclude_task_id: uuid.UUID | None = None
    ) -> TimerSession | None:
        stmt = select(TimerSession).where(
            TimerSession.organization_id == organization_id,
            TimerSession.employee_id == employee_id,
            TimerSession.end_time.is_(None),
        )
        if exclude_task_id is not None:
            stmt = stmt.where(TimerSession.task_id != exclude_task_id)
        return self.db.scalar(stmt)

    # ---- closing (idempotent cleanup) -----------------------------------------------
    def close_open_sessions_for_task(
        self, organization_id: uuid.UUID, task_id: uuid.UUID, now: datetime, *, employee_id: uuid.UUID | None = None
    ) -> None:
        stmt = select(TimerSession).where(
            TimerSession.organization_id == organization_id,
            TimerSession.task_id == task_id,
            TimerSession.end_time.is_(None),
        )
        if employee_id is not None:
            stmt = stmt.where(TimerSession.employee_id == employee_id)
        for session in self.db.scalars(stmt):
            self._close(session, now)

    def close_open_pauses_for_task(
        self, organization_id: uuid.UUID, task_id: uuid.UUID, now: datetime, *, employee_id: uuid.UUID | None = None
    ) -> int:
        last_duration = 0
        stmt = select(TaskPauseLog).where(
            TaskPauseLog.organization_id == organization_id,
            TaskPauseLog.task_id == task_id,
            TaskPauseLog.end_time.is_(None),
        )
        if employee_id is not None:
            stmt = stmt.where(TaskPauseLog.employee_id == employee_id)
        for pause in self.db.scalars(stmt):
            pause.end_time = now
            pause.duration_seconds = int((now - pause.start_time).total_seconds())
            last_duration = pause.duration_seconds
        self.db.flush()
        return last_duration

    @staticmethod
    def _close(session: TimerSession, now: datetime) -> None:
        session.end_time = now
        session.duration_seconds = int((now - session.start_time).total_seconds())

    def close_session(self, session: TimerSession, now: datetime) -> None:
        self._close(session, now)
        self.db.flush()

    # ---- totals ---------------------------------------------------------------------
    def sum_closed_seconds(
        self, organization_id: uuid.UUID, task_id: uuid.UUID, *, employee_id: uuid.UUID | None = None
    ) -> int:
        stmt = select(func.coalesce(func.sum(TimerSession.duration_seconds), 0)).where(
            TimerSession.organization_id == organization_id,
            TimerSession.task_id == task_id,
            TimerSession.end_time.is_not(None),
        )
        if employee_id is not None:
            stmt = stmt.where(TimerSession.employee_id == employee_id)
        return int(self.db.scalar(stmt) or 0)

    def sessions_for_task(self, organization_id: uuid.UUID, task_id: uuid.UUID) -> list[TimerSession]:
        return list(
            self.db.scalars(
                select(TimerSession)
                .where(TimerSession.organization_id == organization_id, TimerSession.task_id == task_id)
                .order_by(TimerSession.start_time.desc())
            )
        )
