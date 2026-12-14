import uuid

from sqlalchemy import Row, select
from sqlalchemy.orm import Session

from app.models.employee import Employee
from app.models.task import Task
from app.models.task_correction import CorrectionStatus, TaskCorrectionRequest


class TaskCorrectionRepository:
    """Time-correction requests, always scoped by organization_id."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def add(self, correction: TaskCorrectionRequest) -> TaskCorrectionRequest:
        self.db.add(correction)
        self.db.flush()
        return correction

    def get(self, organization_id: uuid.UUID, correction_id: uuid.UUID) -> TaskCorrectionRequest | None:
        return self.db.scalar(
            select(TaskCorrectionRequest).where(
                TaskCorrectionRequest.organization_id == organization_id,
                TaskCorrectionRequest.id == correction_id,
            )
        )

    def pending_exists_for_session(self, organization_id: uuid.UUID, session_id: uuid.UUID) -> bool:
        return self.db.scalar(
            select(TaskCorrectionRequest.id).where(
                TaskCorrectionRequest.organization_id == organization_id,
                TaskCorrectionRequest.session_id == session_id,
                TaskCorrectionRequest.status == CorrectionStatus.PENDING,
            ).limit(1)
        ) is not None

    def _rows_query(self, organization_id: uuid.UUID):
        return (
            select(
                TaskCorrectionRequest,
                Employee.first_name, Employee.last_name, Employee.employee_code,
                Task.task_code, Task.sub_task_code,
            )
            .join(Employee, TaskCorrectionRequest.requested_by_employee_id == Employee.id)
            .join(Task, TaskCorrectionRequest.task_id == Task.id)
            .where(TaskCorrectionRequest.organization_id == organization_id)
        )

    def get_row(self, organization_id: uuid.UUID, correction_id: uuid.UUID) -> Row | None:
        return self.db.execute(
            self._rows_query(organization_id).where(TaskCorrectionRequest.id == correction_id)
        ).first()

    def list(
        self,
        organization_id: uuid.UUID,
        *,
        status: CorrectionStatus | None = None,
        department_id: uuid.UUID | None = None,
        requested_by_employee_id: uuid.UUID | None = None,
        reports_to_user_id: uuid.UUID | None = None,
    ) -> list[Row]:
        stmt = self._rows_query(organization_id)
        if status is not None:
            stmt = stmt.where(TaskCorrectionRequest.status == status)
        if department_id is not None:
            stmt = stmt.where(Task.department_id == department_id)
        if requested_by_employee_id is not None:
            stmt = stmt.where(TaskCorrectionRequest.requested_by_employee_id == requested_by_employee_id)
        if reports_to_user_id is not None:
            stmt = stmt.where(Employee.reports_to_user_id == reports_to_user_id)
        return list(self.db.execute(stmt.order_by(TaskCorrectionRequest.created_at.desc())).all())
