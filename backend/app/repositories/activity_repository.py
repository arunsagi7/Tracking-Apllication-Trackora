import uuid
from datetime import date, datetime, timedelta

from sqlalchemy import Date, cast, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.models.activity import (
    ActivityReclassificationEvent,
    ActivityStateEvent,
    ApplicationUsageEvent,
    MonitoringPolicyAcceptance,
)
from app.models.attendance import WorkSession
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import ActivityState


class ActivityRepository:
    """Every query takes the organization id and filters by it."""

    def __init__(self, db: Session) -> None:
        self.db = db

    # ---- policy ---------------------------------------------------------------------
    def acceptance(self, organization_id: uuid.UUID, employee_id: uuid.UUID, version: str):
        return self.db.scalar(
            select(MonitoringPolicyAcceptance).where(
                MonitoringPolicyAcceptance.organization_id == organization_id,
                MonitoringPolicyAcceptance.employee_id == employee_id,
                MonitoringPolicyAcceptance.policy_version == version,
            )
        )

    def accept(self, organization_id: uuid.UUID, employee_id: uuid.UUID, version: str, now: datetime) -> None:
        self.db.execute(
            pg_insert(MonitoringPolicyAcceptance)
            .values(organization_id=organization_id, employee_id=employee_id, policy_version=version, accepted_at=now)
            .on_conflict_do_nothing(constraint="uq_policy_acceptance_employee_version")
        )

    # ---- upload ---------------------------------------------------------------------
    def get_session(self, organization_id: uuid.UUID, employee_id: uuid.UUID, session_id: uuid.UUID):
        return self.db.scalar(
            select(WorkSession).where(
                WorkSession.organization_id == organization_id,
                WorkSession.employee_id == employee_id,
                WorkSession.id == session_id,
            )
        )

    def insert_app_events(self, rows: list[dict]) -> set[uuid.UUID]:
        if not rows:
            return set()
        stmt = (
            pg_insert(ApplicationUsageEvent).values(rows)
            .on_conflict_do_nothing(constraint="uq_app_usage_employee_client_event")
            .returning(ApplicationUsageEvent.client_event_id)
        )
        return set(self.db.scalars(stmt))

    def insert_state_events(self, rows: list[dict]) -> set[uuid.UUID]:
        if not rows:
            return set()
        stmt = (
            pg_insert(ActivityStateEvent).values(rows)
            .on_conflict_do_nothing(constraint="uq_activity_state_employee_client_event")
            .returning(ActivityStateEvent.client_event_id)
        )
        return set(self.db.scalars(stmt))

    # ---- timeline -------------------------------------------------------------------
    def timeline_apps(self, organization_id, employee_id, start: datetime, end: datetime):
        m = ApplicationUsageEvent
        return list(self.db.scalars(
            select(m).where(m.organization_id == organization_id, m.employee_id == employee_id,
                            m.started_at >= start, m.started_at < end).order_by(m.started_at)
        ))

    def timeline_states(self, organization_id, employee_id, start: datetime, end: datetime):
        m = ActivityStateEvent
        return list(self.db.scalars(
            select(m).where(m.organization_id == organization_id, m.employee_id == employee_id,
                            m.started_at >= start, m.started_at < end).order_by(m.started_at)
        ))

    # ---- aggregation ----------------------------------------------------------------
    @staticmethod
    def _scope(model, organization_id, d_from: date, d_to: date, tz: str, department_id, employee_id):
        local_day = cast(func.timezone(tz, model.started_at), Date)
        conditions = [model.organization_id == organization_id, local_day >= d_from, local_day <= d_to]
        if department_id is not None:
            conditions.append(Employee.department_id == department_id)
        if employee_id is not None:
            conditions.append(model.employee_id == employee_id)
        return local_day, conditions

    def app_totals(self, organization_id, d_from, d_to, tz, department_id, employee_id):
        m = ApplicationUsageEvent
        _, cond = self._scope(m, organization_id, d_from, d_to, tz, department_id, employee_id)
        q = (select(m.app_name, func.sum(m.duration_seconds), func.count(func.distinct(m.employee_id)))
             .join(Employee, (Employee.id == m.employee_id) & (Employee.organization_id == m.organization_id))
             .where(*cond).group_by(m.app_name).order_by(func.sum(m.duration_seconds).desc(), m.app_name))
        return [(n, int(s), int(c)) for n, s, c in self.db.execute(q)]

    def website_totals(self, organization_id, d_from, d_to, tz, department_id, employee_id):
        m = ApplicationUsageEvent
        _, cond = self._scope(m, organization_id, d_from, d_to, tz, department_id, employee_id)
        q = (select(m.domain, func.sum(m.duration_seconds), func.count(func.distinct(m.employee_id)))
             .join(Employee, (Employee.id == m.employee_id) & (Employee.organization_id == m.organization_id))
             .where(*cond, m.domain.is_not(None))
             .group_by(m.domain).order_by(func.sum(m.duration_seconds).desc(), m.domain))
        return [(d, int(s), int(c)) for d, s, c in self.db.execute(q)]

    def app_website_totals(self, organization_id, d_from, d_to, tz, department_id, employee_id):
        """(app_name, domain, seconds, employees) for browser time: which browser each website was used in."""
        m = ApplicationUsageEvent
        _, cond = self._scope(m, organization_id, d_from, d_to, tz, department_id, employee_id)
        q = (select(m.app_name, m.domain, func.sum(m.duration_seconds), func.count(func.distinct(m.employee_id)))
             .join(Employee, (Employee.id == m.employee_id) & (Employee.organization_id == m.organization_id))
             .where(*cond, m.domain.is_not(None))
             .group_by(m.app_name, m.domain).order_by(func.sum(m.duration_seconds).desc(), m.domain))
        return [(a, d, int(s), int(c)) for a, d, s, c in self.db.execute(q)]

    def state_totals_by_employee(self, organization_id, d_from, d_to, tz, department_id, employee_id):
        m = ActivityStateEvent
        _, cond = self._scope(m, organization_id, d_from, d_to, tz, department_id, employee_id)
        effective = func.coalesce(m.reclassified_to, m.state)
        q = (select(Employee.id, Employee.employee_code, Employee.first_name, Employee.last_name,
                    Department.name, effective, func.sum(m.duration_seconds), func.count())
             .join(Employee, (Employee.id == m.employee_id) & (Employee.organization_id == m.organization_id))
             .outerjoin(Department, Department.id == Employee.department_id)
             .where(*cond)
             .group_by(Employee.id, Employee.employee_code, Employee.first_name, Employee.last_name,
                       Department.name, effective))
        return list(self.db.execute(q))

    def report_app_rows(self, organization_id, d_from, d_to, tz, department_id, employee_id):
        m = ApplicationUsageEvent
        day, cond = self._scope(m, organization_id, d_from, d_to, tz, department_id, employee_id)
        q = (select(Employee.id, Employee.employee_code, Employee.first_name, Employee.last_name,
                    Department.name, day.label("day"), m.app_name, m.domain, func.sum(m.duration_seconds))
             .join(Employee, (Employee.id == m.employee_id) & (Employee.organization_id == m.organization_id))
             .outerjoin(Department, Department.id == Employee.department_id)
             .where(*cond)
             .group_by(Employee.id, Employee.employee_code, Employee.first_name, Employee.last_name,
                       Department.name, day, m.app_name, m.domain))
        return list(self.db.execute(q))

    def report_state_rows(self, organization_id, d_from, d_to, tz, department_id, employee_id):
        m = ActivityStateEvent
        day, cond = self._scope(m, organization_id, d_from, d_to, tz, department_id, employee_id)
        effective = func.coalesce(m.reclassified_to, m.state)
        q = (select(Employee.id, Employee.employee_code, Employee.first_name, Employee.last_name,
                    Department.name, day.label("day"), effective, func.sum(m.duration_seconds))
             .join(Employee, (Employee.id == m.employee_id) & (Employee.organization_id == m.organization_id))
             .outerjoin(Department, Department.id == Employee.department_id)
             .where(*cond)
             .group_by(Employee.id, Employee.employee_code, Employee.first_name, Employee.last_name,
                       Department.name, day, effective))
        return list(self.db.execute(q))

    def find_state_event(self, organization_id, employee_id, client_event_id):
        m = ActivityStateEvent
        return self.db.scalar(select(m).where(
            m.organization_id == organization_id, m.employee_id == employee_id,
            m.client_event_id == client_event_id))

    def reclassify_state_event(self, event, to_state, reason, now):
        """Record the employee's choice on the row and append an audit event. Caller ensures it is IDLE."""
        self.db.add(ActivityReclassificationEvent(
            organization_id=event.organization_id, employee_id=event.employee_id,
            state_event_id=event.id, from_state=event.state, to_state=to_state,
            reason=reason, occurred_at=now))
        event.reclassified_to = to_state
        event.reclassified_at = now
        self.db.flush()


__all__ = ["ActivityRepository", "ActivityState"]
