"""Productivity analytics (Step 13).

Reads attendance (Step 10) and activity (Step 12) data. All sums are computed by the database; this
module only scopes, combines and formats. Access: ADMIN/SUPER_ADMIN see the whole organization,
MANAGER only their own department, EMPLOYEE nothing here.

Attendance, active, idle and break time are separate measurements and are never substituted for each
other (see ``DEFINITIONS``).
"""

import base64
import csv
import io
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ForbiddenError, NotFoundError
from app.models.analytics import AnalyticsSettings, ApplicationCategory, ApplicationIcon
from app.models.employee import Employee
from app.models.enums import SessionStatus, UserRole
from app.models.user import User
from app.repositories.analytics_repository import SORTS, AnalyticsRepository
from app.repositories.attendance_repository import AttendanceRepository
from app.schemas.analytics import (
    AppIconOut, AppIconsResponse, AppRow, AppShare, AppsResponse, AppTrendPoint, CategoryConfig, CategoryItem, CategoryRow, DayRow,
    DepartmentRow, DepartmentsResponse, EmployeeDetail, EmployeePage, EmployeeRow, IdleDay, IdleEmployee,
    IdleResponse, Overview, TrendPoint, TrendsResponse,
)
from app.services import attendance_rules as rules_lib
from app.services.access_policy import manager_department_id
from app.services.session_maintenance import close_stale_sessions

MAX_RANGE_DAYS = 366
TOP_APPS_IN_TREND = 5
TOP_APPS_IN_DEPARTMENT = 3


def hms(seconds: int) -> str:
    seconds = max(0, int(seconds))
    return f"{seconds // 3600:02d}:{seconds % 3600 // 60:02d}:{seconds % 60:02d}"


def safe_cell(value: object) -> str:
    """Stops spreadsheet programs from running a cell as a formula (CSV injection)."""
    text = "" if value is None else str(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def _data_url(png: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")


class AnalyticsService:
    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.org = user.organization_id
        self.repo = AnalyticsRepository(db)
        self.attendance = AttendanceRepository(db)
        self._rules = rules_lib.rules_from_settings(self.attendance.get_settings(self.org))
        if user.role not in (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER):
            raise ForbiddenError("Analytics are available to managers and administrators")
        # A session left open past local midnight must not inflate today's numbers.
        close_stale_sessions(db, self.org, self._rules, clock.utcnow())

    # ---- scope ----------------------------------------------------------------------
    @property
    def tz(self) -> str:
        return self._rules.timezone_name

    def _now(self) -> datetime:
        return clock.utcnow()

    def _range(self, d_from: date | None, d_to: date | None) -> tuple[date, date]:
        today = self._now().astimezone(self._rules.tz).date()
        end = d_to or today
        start = d_from or end
        if start > end:
            raise BusinessRuleError("date_from must not be after date_to")
        if (end - start).days + 1 > MAX_RANGE_DAYS:
            raise BusinessRuleError(f"Choose a date range of at most {MAX_RANGE_DAYS} days")
        return start, end

    def _scope(self, department_id: uuid.UUID | None, employee_id: uuid.UUID | None):
        """(department, employee, nothing_visible)."""
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None:
                return None, None, True
            if department_id is not None and department_id != own:
                raise ForbiddenError("Managers can only view their own department")
            department_id = own
        elif department_id is not None and self.repo.get_department(self.org, department_id) is None:
            raise NotFoundError("Department not found")
        if employee_id is not None:
            self._visible_employee(employee_id)
        return department_id, employee_id, False

    def _visible_employee(self, employee_id: uuid.UUID) -> Employee:
        employee = self.attendance.get_employee(self.org, employee_id)
        if employee is None:
            raise NotFoundError("Employee not found")
        if self.user.role == UserRole.MANAGER and employee.department_id != manager_department_id(self.user):
            raise NotFoundError("Employee not found")
        return employee

    def _categories(self) -> dict[str, str]:
        return {c.app_key: c.category for c in self.repo.categories(self.org)}

    # ---- live time of sessions that are still open ------------------------------------
    def _live(self, d_from, d_to, department_id, employee_id):
        """Per employee and per attendance date: (net work seconds, open-break seconds) of OPEN sessions."""
        from app.services.attendance_service import AttendanceService  # reuse its net-time rule

        now = self._now()
        rows = self.repo.open_sessions(self.org, department_id, employee_id)
        breaks = self.repo.active_breaks([s.id for s, _ in rows])
        by_emp: dict[uuid.UUID, list] = defaultdict(lambda: [0, 0])
        by_day: dict[date, list] = defaultdict(lambda: [0, 0])
        working = on_break = 0
        for session, day in rows:
            items = breaks.get(session.id, [])
            net, _ = AttendanceService._net_so_far(session, items, now)  # noqa: SLF001
            open_break = sum(rules_lib.duration_seconds(b.break_start_at, now) for b in items
                             if b.status == SessionStatus.ACTIVE)
            if open_break:
                on_break += 1
            else:
                working += 1
            if d_from <= day <= d_to:
                by_emp[session.employee_id][0] += net
                by_emp[session.employee_id][1] += open_break
                by_day[day][0] += net
                by_day[day][1] += open_break
        return by_emp, by_day, working, on_break

    # ---- overview -------------------------------------------------------------------
    def overview(self, d_from, d_to, department_id, employee_id) -> Overview:
        start, end = self._range(d_from, d_to)
        department_id, employee_id, nothing = self._scope(department_id, employee_id)
        empty = Overview(date_from=start, date_to=end, timezone=self.tz, total_employees=0, working_now=0,
                         on_break_now=0, employees_with_activity=0, attendance_seconds=0, active_seconds=0,
                         idle_seconds=0, break_seconds=0, recorded_app_seconds=0, avg_active_seconds=0,
                         avg_idle_seconds=0)
        if nothing:
            return empty
        work, brk = self.repo.attendance_total(self.org, start, end, department_id, employee_id)
        by_emp, _, working, on_break = self._live(start, end, department_id, employee_id)
        work += sum(v[0] for v in by_emp.values())
        brk += sum(v[1] for v in by_emp.values())
        active, idle, _, _, people = self.repo.state_total(self.org, self.tz, start, end, department_id, employee_id)
        apps = self.repo.app_total(self.org, self.tz, start, end, department_id, employee_id)
        return empty.model_copy(update=dict(
            total_employees=self.repo.count_employees(self.org, department_id, employee_id),
            working_now=working, on_break_now=on_break, employees_with_activity=people, attendance_seconds=work,
            active_seconds=active, idle_seconds=idle, break_seconds=brk, recorded_app_seconds=apps,
            avg_active_seconds=active // people if people else 0, avg_idle_seconds=idle // people if people else 0))

    # ---- employees ------------------------------------------------------------------
    def _employee_rows(self, rows, top, live) -> list[EmployeeRow]:
        out = []
        for emp, dept, work, brk, active, idle, last, has in rows:
            lw, lb = live.get(emp.id, (0, 0))
            app, app_sec = top.get(emp.id, (None, 0))
            out.append(EmployeeRow(
                employee_id=emp.id, employee_code=emp.employee_code,
                employee_name=f"{emp.first_name} {emp.last_name or ''}".strip(), department_id=emp.department_id,
                department_name=dept, attendance_seconds=int(work) + lw, active_seconds=int(active),
                idle_seconds=int(idle), break_seconds=int(brk) + lb, has_activity=bool(has), top_app=app,
                top_app_seconds=app_sec, last_activity_at=last))
        return out

    def employees(self, d_from, d_to, department_id, employee_id, search, sort, descending, page, page_size) -> EmployeePage:
        if sort not in SORTS:
            raise BusinessRuleError("Unknown sort column")
        start, end = self._range(d_from, d_to)
        department_id, employee_id, nothing = self._scope(department_id, employee_id)
        if nothing:
            return EmployeePage(date_from=start, date_to=end, timezone=self.tz, items=[], total=0, page=page, page_size=page_size)
        total, rows = self.repo.employee_page(self.org, self.tz, start, end, department_id, employee_id,
                                              (search or "").strip(), sort, descending, page, page_size)
        ids = [r[0].id for r in rows]
        top = self.repo.top_apps_for(self.org, self.tz, start, end, ids)
        live, _, _, _ = self._live(start, end, department_id, employee_id)
        return EmployeePage(date_from=start, date_to=end, timezone=self.tz,
                            items=self._employee_rows(rows, top, live), total=total, page=page, page_size=page_size)

    def employee_detail(self, employee_id, d_from, d_to) -> EmployeeDetail:
        start, end = self._range(d_from, d_to)
        self._scope(None, employee_id)
        page = self.employees(start, end, None, employee_id, None, "name", False, 1, 1)
        if not page.items:
            raise NotFoundError("Employee not found")
        trend = self.trends(start, end, None, employee_id, "day")
        days = [DayRow(date=p.bucket, attendance_seconds=p.attendance_seconds, active_seconds=p.active_seconds,
                       idle_seconds=p.idle_seconds, break_seconds=p.break_seconds, app_seconds=p.app_seconds)
                for p in trend.points]
        apps = self.apps(start, end, None, employee_id).apps
        return EmployeeDetail(date_from=start, date_to=end, timezone=self.tz, employee=page.items[0], days=days, apps=apps)

    # ---- applications ---------------------------------------------------------------
    def apps(self, d_from, d_to, department_id, employee_id) -> AppsResponse:
        start, end = self._range(d_from, d_to)
        department_id, employee_id, nothing = self._scope(department_id, employee_id)
        rows = [] if nothing else self.repo.app_rows(self.org, self.tz, start, end, department_id, employee_id)
        total = sum(r[1] for r in rows)
        cats = self._categories()
        pct = lambda s: round(100 * s / total, 1) if total else 0.0  # noqa: E731
        apps = [AppRow(app_name=n, category=cats.get(n.lower()), total_seconds=s, percent=pct(s), sessions=c, employees=e)
                for n, s, c, e in rows]
        by_cat: dict[str | None, int] = defaultdict(int)
        for a in apps:
            by_cat[a.category] += a.total_seconds
        categories = [CategoryRow(category=k, total_seconds=v, percent=pct(v))
                      for k, v in sorted(by_cat.items(), key=lambda kv: (-kv[1], kv[0] or ""))]
        return AppsResponse(date_from=start, date_to=end, timezone=self.tz, total_seconds=total, apps=apps, categories=categories)

    # ---- idle -----------------------------------------------------------------------
    def idle(self, d_from, d_to, department_id, employee_id) -> IdleResponse:
        start, end = self._range(d_from, d_to)
        department_id, employee_id, nothing = self._scope(department_id, employee_id)
        base = IdleResponse(date_from=start, date_to=end, timezone=self.tz, total_idle_seconds=0, active_seconds=0,
                            periods=0, avg_period_seconds=0, longest_period_seconds=0, daily=[], employees=[])
        if nothing:
            return base
        active, idle, periods, longest, _ = self.repo.state_total(self.org, self.tz, start, end, department_id, employee_id)
        series = self.repo.state_series(self.org, self.tz, start, end, "day", department_id, employee_id)
        daily = [IdleDay(date=d, idle_seconds=v[1], periods=v[2], longest_seconds=v[3])
                 for d, v in sorted(series.items()) if v[1] or v[2]]
        people = [IdleEmployee(employee_id=i, employee_code=c, employee_name=f"{f} {l or ''}".strip(), department_name=d,
                               idle_seconds=int(s), periods=int(n), longest_seconds=int(m))
                  for i, c, f, l, d, s, n, m in self.repo.idle_by_employee(self.org, self.tz, start, end, department_id, employee_id)]
        return base.model_copy(update=dict(total_idle_seconds=idle, active_seconds=active, periods=periods,
                                           avg_period_seconds=idle // periods if periods else 0,
                                           longest_period_seconds=longest, daily=daily, employees=people))

    # ---- trends ---------------------------------------------------------------------
    def trends(self, d_from, d_to, department_id, employee_id, granularity) -> TrendsResponse:
        if granularity not in ("day", "week", "month"):
            raise BusinessRuleError("granularity must be day, week or month")
        start, end = self._range(d_from, d_to)
        department_id, employee_id, nothing = self._scope(department_id, employee_id)
        if nothing:
            return TrendsResponse(date_from=start, date_to=end, timezone=self.tz, granularity=granularity,
                                  points=[], top_apps=[], app_points=[])
        att = self.repo.attendance_series(self.org, start, end, granularity, department_id, employee_id)
        st = self.repo.state_series(self.org, self.tz, start, end, granularity, department_id, employee_id)
        apps = self.repo.app_series(self.org, self.tz, start, end, granularity, department_id, employee_id)
        _, live_days, _, _ = self._live(start, end, department_id, employee_id)
        live: dict[date, list[int]] = defaultdict(lambda: [0, 0])
        for day, (net, ob) in live_days.items():
            key = day if granularity == "day" else (day - timedelta(days=day.weekday()) if granularity == "week" else day.replace(day=1))
            live[key][0] += net
            live[key][1] += ob
        app_total: dict[date, int] = defaultdict(int)
        per_app: dict[str, int] = defaultdict(int)
        for b, n, s in apps:
            app_total[b] += s
            per_app[n] += s
        top = [n for n, _ in sorted(per_app.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_APPS_IN_TREND]]
        buckets = sorted(set(att) | set(st) | set(app_total) | set(live))
        points = [TrendPoint(bucket=b, attendance_seconds=att.get(b, (0, 0))[0] + (live[b][0] if b in live else 0),
                             active_seconds=st.get(b, (0,) * 4)[0], idle_seconds=st.get(b, (0,) * 4)[1],
                             break_seconds=att.get(b, (0, 0))[1] + (live[b][1] if b in live else 0),
                             app_seconds=app_total.get(b, 0)) for b in buckets]
        grid: dict[date, dict[str, int]] = defaultdict(dict)
        for b, n, s in apps:
            if n in top:
                grid[b][n] = s
        app_points = [AppTrendPoint(bucket=b, apps=grid.get(b, {}), other_seconds=app_total.get(b, 0) - sum(grid.get(b, {}).values()))
                      for b in sorted(app_total)]
        return TrendsResponse(date_from=start, date_to=end, timezone=self.tz, granularity=granularity, points=points,
                              top_apps=top, app_points=app_points)

    # ---- departments ----------------------------------------------------------------
    def departments(self, d_from, d_to, department_id) -> DepartmentsResponse:
        start, end = self._range(d_from, d_to)
        department_id, _, nothing = self._scope(department_id, None)
        if nothing:
            return DepartmentsResponse(date_from=start, date_to=end, timezone=self.tz, items=[])
        counts = self.repo.employee_counts_by_department(self.org, department_id)
        att = self.repo.attendance_by_department(self.org, start, end, department_id)
        st = self.repo.states_by_department(self.org, self.tz, start, end, department_id)
        apps: dict[uuid.UUID | None, list[tuple[str, int]]] = defaultdict(list)
        for d, n, s in self.repo.apps_by_department(self.org, self.tz, start, end, department_id):
            apps[d].append((n, s))
        groups = [(d, name) for d, name in self.repo.departments(self.org, department_id)]
        if department_id is None and None in {*counts, *att, *st}:
            groups.append((None, "No department"))
        items = []
        for d, name in groups:
            a, i, people = st.get(d, (0, 0, 0))
            top = sorted(apps.get(d, []), key=lambda kv: (-kv[1], kv[0]))[:TOP_APPS_IN_DEPARTMENT]
            items.append(DepartmentRow(
                department_id=d, department_name=name, employee_count=counts.get(d, 0), employees_with_activity=people,
                attendance_seconds=att.get(d, (0, 0))[0], active_seconds=a, idle_seconds=i, break_seconds=att.get(d, (0, 0))[1],
                avg_active_seconds=a // people if people else 0, avg_idle_seconds=i // people if people else 0,
                top_apps=[AppShare(app_name=n, seconds=s) for n, s in top]))
        return DepartmentsResponse(date_from=start, date_to=end, timezone=self.tz, items=items)

    # ---- configuration --------------------------------------------------------------
    def app_icons(self) -> AppIconsResponse:
        """Icons and product names of the organization's applications (application metadata, not people)."""
        rows = self.db.scalars(select(ApplicationIcon).where(
            ApplicationIcon.organization_id == self.org).order_by(ApplicationIcon.app_key)).all()
        return AppIconsResponse(items=[AppIconOut(app_name=r.app_name, display_name=r.display_name, icon=_data_url(r.icon_png))
                                       for r in rows])

    def category_config(self) -> CategoryConfig:
        row = self.repo.settings(self.org)
        return CategoryConfig(classification_policy=row.classification_policy if row else "",
                              categories=[CategoryItem(app_name=c.app_name, category=c.category) for c in self.repo.categories(self.org)])

    def _require_admin(self) -> None:
        if self.user.role not in (UserRole.SUPER_ADMIN, UserRole.ADMIN):
            raise ForbiddenError("Only administrators can change application categories")

    def set_category(self, app_name: str, category: str | None) -> CategoryConfig:
        self._require_admin()
        key = app_name.lower()
        row = next((c for c in self.repo.categories(self.org) if c.app_key == key), None)
        if category is None:
            if row is not None:
                self.db.delete(row)
        elif row is None:
            self.db.add(ApplicationCategory(organization_id=self.org, app_key=key, app_name=app_name,
                                            category=category, updated_by_user_id=self.user.id))
        else:
            row.category, row.app_name, row.updated_by_user_id = category, app_name, self.user.id
        self.db.commit()
        return self.category_config()

    def set_policy(self, text: str) -> CategoryConfig:
        self._require_admin()
        row = self.repo.settings(self.org)
        if row is None:
            self.db.add(AnalyticsSettings(organization_id=self.org, classification_policy=text.strip(),
                                          updated_by_user_id=self.user.id, updated_at=self._now()))
        else:
            row.classification_policy, row.updated_by_user_id, row.updated_at = text.strip(), self.user.id, self._now()
        self.db.commit()
        return self.category_config()

    # ---- CSV export -----------------------------------------------------------------
    def export_csv(self, kind: str, d_from, d_to, department_id, employee_id, search=None, sort="name", descending=False,
                   granularity="day") -> tuple[str, str]:
        """(file name, CSV text). Same scoping and filters as the screen it exports."""
        start, end = self._range(d_from, d_to)
        header: list[tuple[str, ...]] = []
        dur = lambda label: (f"{label} (hh:mm:ss)", f"{label} (seconds)")  # noqa: E731

        def pair(v: int) -> tuple[str, int]:
            return hms(v), v

        if kind == "employees":
            rows = []
            page = 1
            while True:
                chunk = self.employees(start, end, department_id, employee_id, search, sort, descending, page, 100)
                rows += chunk.items
                if len(rows) >= chunk.total or not chunk.items:
                    break
                page += 1
            header = [("Employee name", "Employee ID", "Department", *dur("Attendance"), *dur("Active"), *dur("Idle"),
                       *dur("Break"), "Top application", "Last activity (UTC)")]
            body = [(r.employee_name, r.employee_code, r.department_name or "", *pair(r.attendance_seconds), *pair(r.active_seconds),
                     *pair(r.idle_seconds), *pair(r.break_seconds), r.top_app or "",
                     r.last_activity_at.astimezone(UTC).isoformat() if r.last_activity_at else "") for r in rows]
        elif kind == "apps":
            data = self.apps(start, end, department_id, employee_id)
            header = [("Application", "Category", *dur("Usage"), "Share of recorded application time (%)", "Usage records", "Employees")]
            body = [(a.app_name, a.category or "", *pair(a.total_seconds), a.percent, a.sessions, a.employees) for a in data.apps]
        elif kind == "departments":
            data = self.departments(start, end, department_id)
            header = [("Department", "Employees", *dur("Attendance"), *dur("Average active per employee"),
                       *dur("Average idle per employee"), "Top applications")]
            body = [(d.department_name, d.employee_count, *pair(d.attendance_seconds), *pair(d.avg_active_seconds),
                     *pair(d.avg_idle_seconds), "; ".join(f"{a.app_name} ({hms(a.seconds)})" for a in d.top_apps)) for d in data.items]
        elif kind == "idle":
            data = self.idle(start, end, department_id, employee_id)
            header = [("Date", *dur("Idle"), "Idle periods", *dur("Longest idle period"))]
            body = [(d.date.isoformat(), *pair(d.idle_seconds), d.periods, *pair(d.longest_seconds)) for d in data.daily]
        elif kind == "trends":
            data = self.trends(start, end, department_id, employee_id, granularity)
            header = [(f"Period start ({granularity})", *dur("Attendance"), *dur("Active"), *dur("Idle"), *dur("Break"),
                       *dur("Application usage"))]
            body = [(p.bucket.isoformat(), *pair(p.attendance_seconds), *pair(p.active_seconds), *pair(p.idle_seconds),
                     *pair(p.break_seconds), *pair(p.app_seconds)) for p in data.points]
        else:
            raise BusinessRuleError("Unknown report type")

        dept = self.repo.get_department(self.org, department_id) if department_id else None
        names = dept.name if dept else ""
        out = io.StringIO()
        w = csv.writer(out, lineterminator="\r\n")
        w.writerow([f"# Trackora {kind} report"])
        w.writerow(["# Generated at (UTC)", self._now().astimezone(UTC).isoformat(timespec="seconds")])
        w.writerow(["# Date range", f"{start.isoformat()} to {end.isoformat()}", f"Time zone: {self.tz}"])
        w.writerow(["# Filters", f"department={safe_cell(names) or 'all'}", f"employee={'selected' if employee_id else 'all'}",
                    f"search={safe_cell(search) if search else ''}"])
        w.writerow(["# Attendance, active, idle and break time are separate measurements; see the Analytics page for definitions."])
        w.writerow([])
        w.writerow(header[0])
        for row in body:
            w.writerow([safe_cell(c) if isinstance(c, str) else c for c in row])
        if not body:
            w.writerow(["# No data for the selected filters"])
        return f"trackora-{kind}-{start.isoformat()}-to-{end.isoformat()}.csv", out.getvalue()
