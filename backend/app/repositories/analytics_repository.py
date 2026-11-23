import uuid
from datetime import date, datetime

from sqlalchemy import Date, and_, case, cast, func, or_, select
from sqlalchemy.orm import Session

from app.models.activity import ActivityStateEvent, ApplicationUsageEvent
from app.models.analytics import AnalyticsSettings, ApplicationCategory
from app.models.attendance import Attendance, BreakSession, WorkSession
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import ActivityState, EmploymentStatus, SessionStatus

SORTS = {"name", "code", "department", "attendance", "active", "idle", "break", "last_activity"}


class AnalyticsRepository:
    """Aggregations run in the database. Every query filters by organization id."""

    def __init__(self, db: Session) -> None:
        self.db = db

    # ---- helpers --------------------------------------------------------------------
    @staticmethod
    def _emp_conditions(org, department_id, employee_id, model=Employee):
        cond = [model.organization_id == org]
        if department_id is not None:
            cond.append(Employee.department_id == department_id)
        if employee_id is not None:
            cond.append(Employee.id == employee_id)
        return cond

    @staticmethod
    def _local_day(model, tz: str):
        return cast(func.timezone(tz, model.started_at), Date)

    @staticmethod
    def _bucket(expr, granularity: str):
        return expr if granularity == "day" else cast(func.date_trunc(granularity, expr), Date)

    def _event_filter(self, model, org, tz, d_from, d_to):
        day = self._local_day(model, tz)
        return day, [model.organization_id == org, day >= d_from, day <= d_to]

    # ---- people / counts ------------------------------------------------------------
    def count_employees(self, org, department_id, employee_id) -> int:
        stmt = select(func.count()).select_from(Employee).where(
            *self._emp_conditions(org, department_id, employee_id),
            Employee.employment_status.in_([EmploymentStatus.ACTIVE, EmploymentStatus.ON_LEAVE]))
        return self.db.scalar(stmt) or 0

    def open_sessions(self, org, department_id, employee_id):
        """(session, attendance_date, employee_id) of every OPEN work session in scope."""
        stmt = (select(WorkSession, Attendance.attendance_date)
                .join(Attendance, and_(Attendance.id == WorkSession.attendance_id,
                                       Attendance.organization_id == WorkSession.organization_id))
                .join(Employee, and_(Employee.id == WorkSession.employee_id,
                                     Employee.organization_id == WorkSession.organization_id))
                .where(WorkSession.status == SessionStatus.ACTIVE, *self._emp_conditions(org, department_id, employee_id,
                                                                                         WorkSession)))
        return list(self.db.execute(stmt))

    def active_breaks(self, session_ids):
        if not session_ids:
            return {}
        rows = self.db.scalars(select(BreakSession).where(BreakSession.work_session_id.in_(session_ids)))
        out: dict[uuid.UUID, list[BreakSession]] = {}
        for b in rows:
            out.setdefault(b.work_session_id, []).append(b)
        return out

    # ---- totals ---------------------------------------------------------------------
    def attendance_total(self, org, d_from, d_to, department_id, employee_id) -> tuple[int, int]:
        q = (select(func.coalesce(func.sum(Attendance.total_work_seconds), 0),
                    func.coalesce(func.sum(Attendance.total_break_seconds), 0))
             .join(Employee, and_(Employee.id == Attendance.employee_id, Employee.organization_id == Attendance.organization_id))
             .where(Attendance.attendance_date >= d_from, Attendance.attendance_date <= d_to,
                    *self._emp_conditions(org, department_id, employee_id, Attendance)))
        work, brk = self.db.execute(q).one()
        return int(work), int(brk)

    def state_total(self, org, tz, d_from, d_to, department_id, employee_id):
        """(active, idle, idle periods, longest idle, employees with activity)."""
        m = ActivityStateEvent
        _, cond = self._event_filter(m, org, tz, d_from, d_to)
        idle = m.state == ActivityState.IDLE
        q = (select(func.coalesce(func.sum(case((m.state == ActivityState.ACTIVE, m.duration_seconds), else_=0)), 0),
                    func.coalesce(func.sum(case((idle, m.duration_seconds), else_=0)), 0),
                    func.count(case((idle, 1))),
                    func.coalesce(func.max(case((idle, m.duration_seconds), else_=0)), 0),
                    func.count(func.distinct(m.employee_id)))
             .join(Employee, and_(Employee.id == m.employee_id, Employee.organization_id == m.organization_id))
             .where(*cond, *self._emp_conditions(org, department_id, employee_id, m)[1:]))
        return tuple(int(x) for x in self.db.execute(q).one())

    def app_total(self, org, tz, d_from, d_to, department_id, employee_id) -> int:
        m = ApplicationUsageEvent
        _, cond = self._event_filter(m, org, tz, d_from, d_to)
        q = (select(func.coalesce(func.sum(m.duration_seconds), 0))
             .join(Employee, and_(Employee.id == m.employee_id, Employee.organization_id == m.organization_id))
             .where(*cond, *self._emp_conditions(org, department_id, employee_id, m)[1:]))
        return int(self.db.scalar(q) or 0)

    # ---- employee table -------------------------------------------------------------
    def employee_page(self, org, tz, d_from, d_to, department_id, employee_id, search, sort, descending, page, size):
        a, s, u = ApplicationUsageEvent, ActivityStateEvent, ApplicationUsageEvent
        att = (select(Attendance.employee_id.label("eid"),
                      func.sum(Attendance.total_work_seconds).label("work"),
                      func.sum(Attendance.total_break_seconds).label("brk"))
               .where(Attendance.organization_id == org, Attendance.attendance_date >= d_from,
                      Attendance.attendance_date <= d_to).group_by(Attendance.employee_id).subquery())
        _, sc = self._event_filter(s, org, tz, d_from, d_to)
        st = (select(s.employee_id.label("eid"),
                     func.sum(case((s.state == ActivityState.ACTIVE, s.duration_seconds), else_=0)).label("active"),
                     func.sum(case((s.state == ActivityState.IDLE, s.duration_seconds), else_=0)).label("idle"),
                     func.max(s.ended_at).label("last"))
              .where(*sc).group_by(s.employee_id).subquery())
        _, ac = self._event_filter(a, org, tz, d_from, d_to)
        ap = (select(a.employee_id.label("eid"), func.sum(a.duration_seconds).label("apps"),
                     func.max(a.ended_at).label("last"))
              .where(*ac).group_by(a.employee_id).subquery())

        work = func.coalesce(att.c.work, 0)
        brk = func.coalesce(att.c.brk, 0)
        active = func.coalesce(st.c.active, 0)
        idle = func.coalesce(st.c.idle, 0)
        last = func.greatest(st.c.last, ap.c.last)
        name = func.lower(Employee.first_name + " " + func.coalesce(Employee.last_name, ""))
        keys = {"name": name, "code": func.lower(Employee.employee_code),
                "department": func.lower(func.coalesce(Department.name, "")), "attendance": work,
                "active": active, "idle": idle, "break": brk, "last_activity": last}

        base = (select(Employee, Department.name, work.label("work"), brk.label("brk"), active.label("active"),
                       idle.label("idle"), last.label("last"),
                       (st.c.eid.is_not(None) | ap.c.eid.is_not(None)).label("has_activity"))
                .outerjoin(Department, and_(Department.id == Employee.department_id,
                                            Department.organization_id == Employee.organization_id))
                .outerjoin(att, att.c.eid == Employee.id)
                .outerjoin(st, st.c.eid == Employee.id)
                .outerjoin(ap, ap.c.eid == Employee.id)
                .where(*self._emp_conditions(org, department_id, employee_id),
                       or_(Employee.employment_status != EmploymentStatus.INACTIVE, att.c.eid.is_not(None),
                           st.c.eid.is_not(None), ap.c.eid.is_not(None))))
        if search:
            like = f"%{search.lower()}%"
            base = base.where(or_(name.like(like), func.lower(Employee.employee_code).like(like)))
        total = self.db.scalar(select(func.count()).select_from(base.order_by(None).subquery())) or 0
        key = keys[sort]
        order = (key.desc().nulls_last() if descending else key.asc().nulls_last())
        rows = list(self.db.execute(base.order_by(order, Employee.id).limit(size).offset((page - 1) * size)))
        return total, rows

    def top_apps_for(self, org, tz, d_from, d_to, employee_ids):
        if not employee_ids:
            return {}
        m = ApplicationUsageEvent
        _, cond = self._event_filter(m, org, tz, d_from, d_to)
        q = (select(m.employee_id, m.app_name, func.sum(m.duration_seconds))
             .where(*cond, m.employee_id.in_(employee_ids)).group_by(m.employee_id, m.app_name))
        best: dict[uuid.UUID, tuple[str, int]] = {}
        for eid, app, sec in self.db.execute(q):
            sec = int(sec)
            cur = best.get(eid)
            if cur is None or sec > cur[1] or (sec == cur[1] and app < cur[0]):
                best[eid] = (app, sec)
        return best

    # ---- applications ---------------------------------------------------------------
    def app_rows(self, org, tz, d_from, d_to, department_id, employee_id):
        m = ApplicationUsageEvent
        _, cond = self._event_filter(m, org, tz, d_from, d_to)
        q = (select(m.app_name, func.sum(m.duration_seconds), func.count(), func.count(func.distinct(m.employee_id)))
             .join(Employee, and_(Employee.id == m.employee_id, Employee.organization_id == m.organization_id))
             .where(*cond, *self._emp_conditions(org, department_id, employee_id, m)[1:])
             .group_by(m.app_name).order_by(func.sum(m.duration_seconds).desc(), m.app_name))
        return [(n, int(s), int(c), int(e)) for n, s, c, e in self.db.execute(q)]

    # ---- series ---------------------------------------------------------------------
    def attendance_series(self, org, d_from, d_to, granularity, department_id, employee_id):
        bucket = self._bucket(Attendance.attendance_date, granularity)
        q = (select(bucket, func.sum(Attendance.total_work_seconds), func.sum(Attendance.total_break_seconds))
             .join(Employee, and_(Employee.id == Attendance.employee_id, Employee.organization_id == Attendance.organization_id))
             .where(Attendance.attendance_date >= d_from, Attendance.attendance_date <= d_to,
                    *self._emp_conditions(org, department_id, employee_id, Attendance))
             .group_by(bucket))
        return {b: (int(w or 0), int(k or 0)) for b, w, k in self.db.execute(q)}

    def state_series(self, org, tz, d_from, d_to, granularity, department_id, employee_id):
        m = ActivityStateEvent
        day, cond = self._event_filter(m, org, tz, d_from, d_to)
        bucket = self._bucket(day, granularity)
        idle = m.state == ActivityState.IDLE
        q = (select(bucket, func.sum(case((m.state == ActivityState.ACTIVE, m.duration_seconds), else_=0)),
                    func.sum(case((idle, m.duration_seconds), else_=0)), func.count(case((idle, 1))),
                    func.max(case((idle, m.duration_seconds), else_=0)))
             .join(Employee, and_(Employee.id == m.employee_id, Employee.organization_id == m.organization_id))
             .where(*cond, *self._emp_conditions(org, department_id, employee_id, m)[1:]).group_by(bucket))
        return {b: (int(a or 0), int(i or 0), int(p or 0), int(lg or 0)) for b, a, i, p, lg in self.db.execute(q)}

    def app_series(self, org, tz, d_from, d_to, granularity, department_id, employee_id):
        m = ApplicationUsageEvent
        day, cond = self._event_filter(m, org, tz, d_from, d_to)
        bucket = self._bucket(day, granularity)
        q = (select(bucket, m.app_name, func.sum(m.duration_seconds))
             .join(Employee, and_(Employee.id == m.employee_id, Employee.organization_id == m.organization_id))
             .where(*cond, *self._emp_conditions(org, department_id, employee_id, m)[1:])
             .group_by(bucket, m.app_name))
        return [(b, n, int(s)) for b, n, s in self.db.execute(q)]

    def idle_by_employee(self, org, tz, d_from, d_to, department_id, employee_id, limit=10):
        m = ActivityStateEvent
        _, cond = self._event_filter(m, org, tz, d_from, d_to)
        q = (select(Employee.id, Employee.employee_code, Employee.first_name, Employee.last_name, Department.name,
                    func.sum(m.duration_seconds), func.count(), func.max(m.duration_seconds))
             .join(Employee, and_(Employee.id == m.employee_id, Employee.organization_id == m.organization_id))
             .outerjoin(Department, Department.id == Employee.department_id)
             .where(*cond, m.state == ActivityState.IDLE, *self._emp_conditions(org, department_id, employee_id, m)[1:])
             .group_by(Employee.id, Employee.employee_code, Employee.first_name, Employee.last_name, Department.name)
             .order_by(func.sum(m.duration_seconds).desc(), Employee.employee_code).limit(limit))
        return list(self.db.execute(q))

    # ---- departments ----------------------------------------------------------------
    def get_department(self, org, department_id):
        return self.db.scalar(select(Department).where(Department.organization_id == org, Department.id == department_id))

    def departments(self, org, department_id):
        q = select(Department.id, Department.name).where(Department.organization_id == org)
        if department_id is not None:
            q = q.where(Department.id == department_id)
        return list(self.db.execute(q.order_by(func.lower(Department.name))))

    def employee_counts_by_department(self, org, department_id):
        q = (select(Employee.department_id, func.count()).where(
            *self._emp_conditions(org, department_id, None),
            Employee.employment_status.in_([EmploymentStatus.ACTIVE, EmploymentStatus.ON_LEAVE]))
            .group_by(Employee.department_id))
        return {d: int(c) for d, c in self.db.execute(q)}

    def attendance_by_department(self, org, d_from, d_to, department_id):
        q = (select(Employee.department_id, func.sum(Attendance.total_work_seconds), func.sum(Attendance.total_break_seconds))
             .join(Employee, and_(Employee.id == Attendance.employee_id, Employee.organization_id == Attendance.organization_id))
             .where(Attendance.attendance_date >= d_from, Attendance.attendance_date <= d_to,
                    *self._emp_conditions(org, department_id, None, Attendance)).group_by(Employee.department_id))
        return {d: (int(w or 0), int(b or 0)) for d, w, b in self.db.execute(q)}

    def states_by_department(self, org, tz, d_from, d_to, department_id):
        m = ActivityStateEvent
        _, cond = self._event_filter(m, org, tz, d_from, d_to)
        q = (select(Employee.department_id,
                    func.sum(case((m.state == ActivityState.ACTIVE, m.duration_seconds), else_=0)),
                    func.sum(case((m.state == ActivityState.IDLE, m.duration_seconds), else_=0)),
                    func.count(func.distinct(m.employee_id)))
             .join(Employee, and_(Employee.id == m.employee_id, Employee.organization_id == m.organization_id))
             .where(*cond, *self._emp_conditions(org, department_id, None, m)[1:]).group_by(Employee.department_id))
        return {d: (int(a or 0), int(i or 0), int(n)) for d, a, i, n in self.db.execute(q)}

    def apps_by_department(self, org, tz, d_from, d_to, department_id):
        m = ApplicationUsageEvent
        _, cond = self._event_filter(m, org, tz, d_from, d_to)
        q = (select(Employee.department_id, m.app_name, func.sum(m.duration_seconds))
             .join(Employee, and_(Employee.id == m.employee_id, Employee.organization_id == m.organization_id))
             .where(*cond, *self._emp_conditions(org, department_id, None, m)[1:])
             .group_by(Employee.department_id, m.app_name))
        return [(d, n, int(s)) for d, n, s in self.db.execute(q)]

    # ---- configuration --------------------------------------------------------------
    def categories(self, org):
        return list(self.db.scalars(select(ApplicationCategory).where(ApplicationCategory.organization_id == org)
                                    .order_by(func.lower(ApplicationCategory.app_name))))

    def settings(self, org):
        return self.db.scalar(select(AnalyticsSettings).where(AnalyticsSettings.organization_id == org))


__all__ = ["AnalyticsRepository", "SORTS", "date", "datetime"]
