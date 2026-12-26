"""Activity monitoring: policy acceptance, event upload and read-only reports (Step 12).

Rules that are enforced here (never trusted from the client):
* the employee and the organization ALWAYS come from the access token, never from the request body;
* events are accepted only for a work session that belongs to that employee;
* events must lie inside the work session (so nothing is recorded outside an authorized session);
* recording requires the current monitoring policy to be accepted;
* re-sent events (same client_event_id) are ignored, not duplicated.
"""

import base64
import binascii
import re
import struct
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.core import clock, monitoring_policy
from app.core.web_domain import normalize_domain
from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.models.activity import ActivityStateEvent, IdleRequestStatus, IdleTimeRequest, MonitoringPolicyAcceptance
from app.models.analytics import ApplicationIcon
from app.models.employee import Employee
from app.models.enums import ActivityState, EmploymentStatus, SessionStatus, UserRole
from app.models.notification import Notification, NotificationEventType
from app.models.user import User
from app.repositories.activity_repository import ActivityRepository
from app.repositories.attendance_repository import AttendanceRepository
from app.schemas.activity import (
    MAX_BATCH,
    MAX_ICON_BYTES,
    AppIconResult,
    AppIconUpload,
    KnownAppIcons,
    RejectedIcon,
    ActivityReport,
    IdleRequestCreate,
    IdleRequestDecision,
    IdleRequestResponse,
    AppUsageRow,
    AppUsageSummary,
    IdleRow,
    IdleSummary,
    MyActivitySummary,
    MyAppUsage,
    MyWebsiteUsage,
    MyDailyActivity,
    ReclassifyIdleRequest,
    ReclassifyResult,
    PolicyResponse,
    RejectedEvent,
    ReportApp,
    ReportWebsite,
    ReportRow,
    Timeline,
    TimelineItem,
    WebsiteUsageRow,
    WebsiteUsageSummary,
    TrackingStatus,
    UploadRequest,
    UploadResult,
)
from app.services import attendance_rules as rules_lib, live_monitoring
from app.services.session_maintenance import close_stale_sessions
from app.services.access_policy import manager_department_id

MAX_RANGE_DAYS = 31
CLOCK_SKEW = timedelta(seconds=90)       # tolerated difference between the PC clock and the server
UPLOAD_WINDOW = timedelta(days=7)        # a queued batch may be sent up to 7 days after clock-out
MAX_EVENT_SECONDS = 8 * 3600
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def clean_name(value: str) -> str:
    return _CONTROL.sub("", value).strip()[:255]


_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def check_icon_png(png_base64: str) -> tuple[bytes | None, str | None]:
    """Decodes and checks an uploaded icon: a real PNG, small, between 16 and 256 pixels square-ish."""
    try:
        data = base64.b64decode(png_base64, validate=True)
    except (binascii.Error, ValueError):
        return None, "not_base64"
    if len(data) > MAX_ICON_BYTES:
        return None, "too_large"
    if len(data) < 33 or not data.startswith(_PNG_SIGNATURE) or data[12:16] != b"IHDR":
        return None, "not_png"
    width, height = struct.unpack(">II", data[16:24])
    if not (16 <= width <= 256 and 16 <= height <= 256) or max(width, height) > 2 * min(width, height):
        return None, "bad_size"
    return data, None


class ActivityService:
    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.repo = ActivityRepository(db)
        self.attendance = AttendanceRepository(db)

    # ---- helpers --------------------------------------------------------------------
    def _now(self) -> datetime:
        return clock.utcnow()

    def _tz(self) -> ZoneInfo:
        return rules_lib.rules_from_settings(self.attendance.get_settings(self.organization_id)).tz

    def _tz_name(self) -> str:
        return rules_lib.rules_from_settings(self.attendance.get_settings(self.organization_id)).timezone_name

    def _my_employee(self) -> Employee:
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile")
        if employee.employment_status == EmploymentStatus.INACTIVE:
            raise ForbiddenError("Inactive employees cannot use activity monitoring")
        return employee

    # ---- policy ---------------------------------------------------------------------
    def _accepted(self, employee_id) -> MonitoringPolicyAcceptance | None:
        """Acceptance of the policy that applies to this organization now (v3, or v4 after a live-monitoring notice)."""
        return live_monitoring.valid_acceptance(self.db, self.organization_id, employee_id)

    def _website_tracking(self, acceptance: MonitoringPolicyAcceptance | None) -> bool:
        """Websites are recorded only under a policy version whose wording discloses it (fail closed)."""
        return (acceptance is not None and monitoring_policy.base_version(acceptance.policy_version)
                in monitoring_policy.WEBSITE_TRACKING_VERSIONS)

    def policy(self) -> PolicyResponse:
        employee = self._my_employee()
        version = live_monitoring.current_policy_version(self.db, self.organization_id)
        accepted = self._accepted(employee.id)
        auth = live_monitoring.open_authorization(self.db, self.organization_id)
        return PolicyResponse(
            version=version, **live_monitoring.policy_texts(version), accepted=accepted is not None,
            accepted_at=accepted.accepted_at if accepted else None,
            direct_monitoring_effective_at=auth.effective_at if auth else None,
        )

    def accept_policy(self, version: str) -> PolicyResponse:
        employee = self._my_employee()
        if version != live_monitoring.current_policy_version(self.db, self.organization_id):
            raise BusinessRuleError("This policy version is out of date. Reload the policy and accept the current one")
        now = self._now()
        if self._accepted(employee.id) is None:
            stale = self.repo.acceptance(self.organization_id, employee.id, version)
            if stale is not None:
                stale.accepted_at = now  # accepted before the current notice: this is the new acceptance
            else:
                self.repo.accept(self.organization_id, employee.id, version, now)
        self.db.commit()
        return self.policy()

    # ---- tracking status ------------------------------------------------------------
    def tracking_status(self) -> TrackingStatus:
        now = self._now()
        base = dict(policy_version=live_monitoring.current_policy_version(self.db, self.organization_id), server_time=now)
        employee = self.user.employee
        if employee is None:
            return TrackingStatus(allowed=False, reason="NO_EMPLOYEE_PROFILE", policy_accepted=False,
                                  work_session_id=None, **base)
        if employee.employment_status == EmploymentStatus.INACTIVE:
            return TrackingStatus(allowed=False, reason="EMPLOYEE_INACTIVE", policy_accepted=False,
                                  work_session_id=None, **base)
        acceptance = self._accepted(employee.id)
        accepted = acceptance is not None
        base["website_tracking"] = self._website_tracking(acceptance)
        rules = rules_lib.rules_from_settings(self.attendance.get_settings(self.organization_id))
        close_stale_sessions(self.db, self.organization_id, rules, now, employee_id=employee.id)
        session = self.attendance.active_session(employee.id)
        if not accepted:
            return TrackingStatus(allowed=False, reason="POLICY_NOT_ACCEPTED", policy_accepted=False,
                                  work_session_id=session.id if session else None, **base)
        if session is None:
            return TrackingStatus(allowed=False, reason="NOT_CLOCKED_IN", policy_accepted=True,
                                  work_session_id=None, **base)
        if self.attendance.active_break(session.id) is not None:
            return TrackingStatus(allowed=False, reason="ON_BREAK", policy_accepted=True,
                                  work_session_id=session.id, **base)
        return TrackingStatus(allowed=True, reason="OK", policy_accepted=True, work_session_id=session.id, **base)

    # ---- upload ---------------------------------------------------------------------
    def upload(self, data: UploadRequest) -> UploadResult:
        employee = self._my_employee()
        if len(data.app_events) + len(data.state_events) > MAX_BATCH:
            raise BusinessRuleError(f"Send at most {MAX_BATCH} events per request")
        acceptance = self._accepted(employee.id)
        if acceptance is None:
            raise ForbiddenError("Accept the monitoring policy before activity is recorded")
        # A domain is kept only if the accepted policy discloses it; otherwise it is dropped, never stored.
        keep_domains = self._website_tracking(acceptance)
        # Organization AND employee are part of the lookup: another person's session is simply "not found".
        session = self.repo.get_session(self.organization_id, employee.id, data.work_session_id)
        if session is None:
            raise NotFoundError("Work session not found")
        now = self._now()
        if session.status == SessionStatus.COMPLETED and session.clock_out_at is not None \
                and now - session.clock_out_at > UPLOAD_WINDOW:
            raise BusinessRuleError("This work session ended too long ago to accept more events")

        lower = session.clock_in_at - CLOCK_SKEW
        upper = (session.clock_out_at if session.clock_out_at is not None else now) + CLOCK_SKEW
        rejected: list[RejectedEvent] = []

        def check(event_id: uuid.UUID, start: datetime, end: datetime) -> str | None:
            if end <= start:
                return "invalid_time_range"
            if (end - start).total_seconds() > MAX_EVENT_SECONDS:
                return "too_long"
            if start < lower or end > upper:
                return "outside_work_session"
            return None

        common = dict(organization_id=self.organization_id, employee_id=employee.id, work_session_id=session.id)
        app_rows, app_ids = [], []
        for e in data.app_events:
            reason = check(e.client_event_id, e.started_at, e.ended_at)
            name = clean_name(e.app_name)
            if reason is None and not name:
                reason = "empty_app_name"
            if reason:
                rejected.append(RejectedEvent(client_event_id=e.client_event_id, reason=reason))
                continue
            app_rows.append(dict(common, client_event_id=e.client_event_id, event_type="FOREGROUND_APP",
                                 app_name=name, process_id=e.process_id,
                                 domain=normalize_domain(e.domain) if keep_domains else None,
                                 started_at=e.started_at.astimezone(UTC), ended_at=e.ended_at.astimezone(UTC),
                                 duration_seconds=int((e.ended_at - e.started_at).total_seconds())))
        state_rows = []
        for s in data.state_events:
            reason = check(s.client_event_id, s.started_at, s.ended_at)
            if reason:
                rejected.append(RejectedEvent(client_event_id=s.client_event_id, reason=reason))
                continue
            state_rows.append(dict(common, client_event_id=s.client_event_id, state=s.state,
                                   started_at=s.started_at.astimezone(UTC), ended_at=s.ended_at.astimezone(UTC),
                                   duration_seconds=int((s.ended_at - s.started_at).total_seconds())))
        # Whole-second durations; sub-second slivers are rejected rather than stored as 0.
        for rows in (app_rows, state_rows):
            for row in list(rows):
                if row["duration_seconds"] < 1:
                    rows.remove(row)
                    rejected.append(RejectedEvent(client_event_id=row["client_event_id"], reason="too_short"))
        inserted = self.repo.insert_app_events(app_rows) | self.repo.insert_state_events(state_rows)
        self.db.commit()
        valid = len(app_rows) + len(state_rows)
        return UploadResult(accepted=len(inserted), duplicates=valid - len(inserted), rejected=len(rejected),
                            rejected_events=rejected)

    # ---- application icons ----------------------------------------------------------
    def _icon_uploader(self) -> Employee:
        employee = self._my_employee()
        if self._accepted(employee.id) is None:
            raise ForbiddenError("Accept the monitoring policy before activity is recorded")
        return employee

    def known_icons(self) -> KnownAppIcons:
        self._icon_uploader()
        keys = self.db.scalars(select(ApplicationIcon.app_key).where(
            ApplicationIcon.organization_id == self.organization_id).order_by(ApplicationIcon.app_key)).all()
        return KnownAppIcons(app_names=list(keys))

    def upload_icons(self, data: AppIconUpload) -> AppIconResult:
        """Stores the icon and product name of applications. The first upload per application is kept."""
        employee = self._icon_uploader()
        rejected: list[RejectedIcon] = []
        rows: dict[str, dict] = {}
        for item in data.icons:
            name = clean_name(item.app_name)
            if not name:
                rejected.append(RejectedIcon(app_name=item.app_name[:255], reason="empty_app_name"))
                continue
            png, reason = check_icon_png(item.png_base64)
            if reason:
                rejected.append(RejectedIcon(app_name=name, reason=reason))
                continue
            display = _CONTROL.sub("", item.display_name or "").strip()[:120] or None
            rows.setdefault(name.lower(), dict(
                organization_id=self.organization_id, app_key=name.lower(), app_name=name, display_name=display,
                icon_png=png, uploaded_by_employee_id=employee.id))
        stored = 0
        if rows:
            stmt = pg_insert(ApplicationIcon).values(list(rows.values())).on_conflict_do_nothing(
                constraint="uq_app_icon_org_app").returning(ApplicationIcon.id)
            stored = len(self.db.execute(stmt).all())
            self.db.commit()
        return AppIconResult(stored=stored, already_known=len(rows) - stored, rejected=rejected)

    # ---- scope ----------------------------------------------------------------------
    def _range(self, d_from: date | None, d_to: date | None) -> tuple[date, date]:
        today = self._now().astimezone(self._tz()).date()
        end = d_to or today
        start = d_from or end
        if start > end:
            raise BusinessRuleError("date_from must not be after date_to")
        if (end - start).days + 1 > MAX_RANGE_DAYS:
            raise BusinessRuleError(f"Choose a date range of at most {MAX_RANGE_DAYS} days")
        return start, end

    def _scope(self, department_id: uuid.UUID | None, employee_id: uuid.UUID | None):
        """(department filter, employee filter, nothing-visible). ADMIN: whole organization; MANAGER: own department."""
        if self.user.role == UserRole.MANAGER:
            own = manager_department_id(self.user)
            if own is None:
                return None, None, True
            if department_id is not None and department_id != own:
                raise ForbiddenError("Managers can only view their own department")
            department_id = own
        if employee_id is not None:
            self._visible_employee(employee_id)
        return department_id, employee_id, False

    def _visible_employee(self, employee_id: uuid.UUID) -> Employee:
        employee = self.attendance.get_employee(self.organization_id, employee_id)
        if employee is None:
            raise NotFoundError("Employee not found")
        if self.user.role == UserRole.MANAGER and employee.department_id != manager_department_id(self.user):
            raise NotFoundError("Employee not found")
        return employee

    # ---- timeline -------------------------------------------------------------------
    def timeline(self, employee_id: uuid.UUID | None, day: date | None) -> Timeline:
        if self.user.role in (UserRole.EMPLOYEE, UserRole.CONSULTANT, UserRole.ACCOUNTANT):
            employee = self._my_employee()
            if employee_id is not None and employee_id != employee.id:
                raise ForbiddenError("You can only view your own activity")
        elif employee_id is None:
            employee = self._my_employee()  # an admin viewing their own profile (if they have one)
        else:
            employee = self._visible_employee(employee_id)
        tz = self._tz()
        local_day = day or self._now().astimezone(tz).date()
        start = datetime.combine(local_day, time.min, tzinfo=tz).astimezone(UTC)
        end = datetime.combine(local_day + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC)
        states = self.repo.timeline_states(self.organization_id, employee.id, start, end)
        requests = self.repo.idle_request_statuses([x.id for x in states if x.state == ActivityState.IDLE])
        items = [
            TimelineItem(kind="APP", started_at=a.started_at, ended_at=a.ended_at, duration_seconds=a.duration_seconds,
                         app_name=a.app_name, process_id=a.process_id, domain=a.domain)
            for a in self.repo.timeline_apps(self.organization_id, employee.id, start, end)
        ] + [
            TimelineItem(kind="STATE", started_at=s.started_at, ended_at=s.ended_at, duration_seconds=s.duration_seconds,
                         state=s.reclassified_to or s.state, client_event_id=s.client_event_id,
                         idle_request_status=(requests[s.id].value if s.id in requests else None))
            for s in states
        ]
        items.sort(key=lambda i: (i.started_at, i.kind))
        name = f"{employee.first_name} {employee.last_name or ''}".strip()
        return Timeline(employee_id=employee.id, employee_name=name, date=local_day, timezone=str(tz), items=items)

    # ---- summaries ------------------------------------------------------------------
    def app_summary(self, d_from, d_to, department_id, employee_id) -> AppUsageSummary:
        start, end = self._range(d_from, d_to)
        department_id, employee_id, nothing = self._scope(department_id, employee_id)
        rows = [] if nothing else self.repo.app_totals(
            self.organization_id, start, end, self._tz_name(), department_id, employee_id)
        return AppUsageSummary(date_from=start, date_to=end, total_seconds=sum(r[1] for r in rows),
                               apps=[AppUsageRow(app_name=n, total_seconds=s, employees=c) for n, s, c in rows])

    def website_summary(self, d_from, d_to, department_id, employee_id) -> WebsiteUsageSummary:
        start, end = self._range(d_from, d_to)
        department_id, employee_id, nothing = self._scope(department_id, employee_id)
        rows = [] if nothing else self.repo.website_totals(
            self.organization_id, start, end, self._tz_name(), department_id, employee_id)
        browsers: dict[str, list[str]] = defaultdict(list)
        if rows:
            for app, domain, _secs, _count in self.repo.app_website_totals(
                    self.organization_id, start, end, self._tz_name(), department_id, employee_id):
                if app not in browsers[domain]:
                    browsers[domain].append(app)
        return WebsiteUsageSummary(date_from=start, date_to=end, total_seconds=sum(r[1] for r in rows),
                                   websites=[WebsiteUsageRow(domain=d, total_seconds=s, employees=c, browsers=browsers[d])
                                             for d, s, c in rows])

    def idle_summary(self, d_from, d_to, department_id, employee_id) -> IdleSummary:
        start, end = self._range(d_from, d_to)
        department_id, employee_id, nothing = self._scope(department_id, employee_id)
        raw = [] if nothing else self.repo.state_totals_by_employee(
            self.organization_id, start, end, self._tz_name(), department_id, employee_id)
        people: dict[uuid.UUID, dict] = {}
        for eid, code, first, last, dept, state, seconds, count in raw:
            p = people.setdefault(eid, dict(code=code, name=f"{first} {last or ''}".strip(), dept=dept,
                                            idle=0, active=0, periods=0))
            if state == ActivityState.IDLE:
                p["idle"] += int(seconds)
                p["periods"] += int(count)
            else:
                p["active"] += int(seconds)
        employees = sorted(
            (IdleRow(employee_id=eid, employee_code=p["code"], employee_name=p["name"], department_name=p["dept"],
                     idle_seconds=p["idle"], active_seconds=p["active"], idle_periods=p["periods"])
             for eid, p in people.items()), key=lambda r: (-r.idle_seconds, r.employee_name.lower()))
        return IdleSummary(date_from=start, date_to=end, total_idle_seconds=sum(r.idle_seconds for r in employees),
                           total_active_seconds=sum(r.active_seconds for r in employees), employees=employees)

    def report(self, d_from, d_to, department_id, employee_id) -> ActivityReport:
        start, end = self._range(d_from, d_to)
        department_id, employee_id, nothing = self._scope(department_id, employee_id)
        tz_name = self._tz_name()
        rows: dict[tuple, dict] = {}

        def row(eid, code, first, last, dept, day):
            return rows.setdefault((eid, day), dict(
                employee_id=eid, employee_code=code, employee_name=f"{first} {last or ''}".strip(),
                department_name=dept, date=day, apps=defaultdict(int), sites=defaultdict(lambda: defaultdict(int)),
                idle=0, active=0))

        if not nothing:
            for eid, code, first, last, dept, day, app, domain, seconds in self.repo.report_app_rows(
                    self.organization_id, start, end, tz_name, department_id, employee_id):
                r = row(eid, code, first, last, dept, day)
                r["apps"][app] += int(seconds)
                if domain:
                    r["sites"][app][domain] += int(seconds)
            for eid, code, first, last, dept, day, state, seconds in self.repo.report_state_rows(
                    self.organization_id, start, end, tz_name, department_id, employee_id):
                r = row(eid, code, first, last, dept, day)
                r["idle" if state == ActivityState.IDLE else "active"] += int(seconds)
        result = []
        for r in sorted(rows.values(), key=lambda x: (-x["date"].toordinal(), x["employee_name"].lower())):
            apps = sorted(r["apps"].items(), key=lambda kv: (-kv[1], kv[0]))
            result.append(ReportRow(
                employee_id=r["employee_id"], employee_code=r["employee_code"], employee_name=r["employee_name"],
                department_name=r["department_name"], date=r["date"], total_usage_seconds=sum(v for _, v in apps),
                idle_seconds=r["idle"], active_seconds=r["active"],
                apps=[ReportApp(app_name=k, seconds=v, websites=[
                    ReportWebsite(domain=d, seconds=sec)
                    for d, sec in sorted(r["sites"][k].items(), key=lambda kv: (-kv[1], kv[0]))])
                    for k, v in apps]))
        return ActivityReport(date_from=start, date_to=end, timezone=tz_name, rows=result)

    def my_summary(self, d_from, d_to) -> MyActivitySummary:
        """The signed-in employee's own active/idle totals, per-day series and app usage for a range.

        Self-only: scoped to this employee's id, so no other employee's data can appear.
        """
        employee = self._my_employee()
        start, end = self._range(d_from, d_to)
        tz_name = self._tz_name()
        daily: dict = {}
        for _eid, _code, _first, _last, _dept, day, state, seconds in self.repo.report_state_rows(
                self.organization_id, start, end, tz_name, None, employee.id):
            bucket = daily.setdefault(day, {"active": 0, "idle": 0})
            bucket["idle" if state == ActivityState.IDLE else "active"] += int(seconds)
        series = [MyDailyActivity(date=day, active_seconds=v["active"], idle_seconds=v["idle"])
                  for day, v in sorted(daily.items())]
        per_browser: dict[str, list[MyWebsiteUsage]] = defaultdict(list)
        for app, domain, secs, _count in self.repo.app_website_totals(
                self.organization_id, start, end, tz_name, None, employee.id):
            per_browser[app].append(MyWebsiteUsage(domain=domain, total_seconds=secs))
        apps = [MyAppUsage(app_name=name, total_seconds=secs, websites=per_browser.get(name, []))
                for name, secs, _count in self.repo.app_totals(
                    self.organization_id, start, end, tz_name, None, employee.id)]
        websites = [MyWebsiteUsage(domain=d, total_seconds=secs)
                    for d, secs, _count in self.repo.website_totals(
                        self.organization_id, start, end, tz_name, None, employee.id)]
        return MyActivitySummary(
            date_from=start, date_to=end, timezone=tz_name,
            total_active_seconds=sum(x.active_seconds for x in series),
            total_idle_seconds=sum(x.idle_seconds for x in series),
            daily=series, apps=apps, websites=websites)

    def reclassify_idle(self, client_event_id, reason) -> ReclassifyResult:
        """Older desktop apps call this when the employee says idle time was work. It no longer counts the time
        as work straight away: it files a request that an admin or manager approves or rejects."""
        req = self._create_idle_request(client_event_id, (reason or "").strip() or "Marked as work from the desktop app")
        event = self.db.get(ActivityStateEvent, req.state_event_id)
        effective = (event.reclassified_to or event.state) if event else ActivityState.IDLE
        return ReclassifyResult(reclassified=effective == ActivityState.ACTIVE, client_event_id=client_event_id,
                                state=effective.value, seconds=event.duration_seconds if event else 0,
                                request_status=req.status.value)

    # ---- idle time -> work requests -------------------------------------------------
    def _create_idle_request(self, client_event_id: uuid.UUID, reason: str) -> IdleTimeRequest:
        employee = self._my_employee()
        event = self.repo.find_state_event(self.organization_id, employee.id, client_event_id)
        if event is None:
            raise NotFoundError("Activity segment not found")
        if event.state != ActivityState.IDLE:
            raise BusinessRuleError("Only idle time can be sent for approval as work")
        existing = self.repo.idle_request_for_event(event.id)
        if existing is not None:
            return existing  # idempotent: one request per idle segment
        req = IdleTimeRequest(organization_id=self.organization_id, employee_id=employee.id, state_event_id=event.id,
                              reason=reason[:500], status=IdleRequestStatus.PENDING, requested_at=self._now(),
                              admin_note="")
        self.repo.add_idle_request(req)
        minutes = max(1, round(event.duration_seconds / 60))
        name = f"{employee.first_name} {employee.last_name or ''}".strip()
        for user_id in self.repo.idle_reviewers(self.organization_id, employee.department_id):
            if user_id == self.user.id:
                continue
            self.db.add(Notification(
                organization_id=self.organization_id, recipient_user_id=user_id, sender_name=name,
                title="Idle time approval requested",
                message=f"{name} says {minutes} min of idle time was work: {reason[:200]}",
                event_type=NotificationEventType.GENERAL, action_url="/corrections?tab=idle"))
        self.db.commit()
        self.db.refresh(req)
        return req

    def _idle_response(self, req, event, employee, department_name, decider_email) -> IdleRequestResponse:
        return IdleRequestResponse(
            id=req.id, employee_id=employee.id, employee_code=employee.employee_code,
            employee_name=f"{employee.first_name} {employee.last_name or ''}".strip(),
            department_name=department_name, client_event_id=event.client_event_id,
            idle_started_at=event.started_at, idle_ended_at=event.ended_at, idle_seconds=event.duration_seconds,
            reason=req.reason, status=req.status.value, requested_at=req.requested_at,
            decided_by_name=decider_email, decided_at=req.decided_at, admin_note=req.admin_note or "")

    def _one_idle_response(self, request_id: uuid.UUID) -> IdleRequestResponse:
        row = self.repo.idle_request_row(self.organization_id, request_id)
        return self._idle_response(*row)

    def request_idle_work(self, data: IdleRequestCreate) -> IdleRequestResponse:
        req = self._create_idle_request(data.client_event_id, data.reason)
        return self._one_idle_response(req.id)

    def my_idle_requests(self, status: IdleRequestStatus | None) -> list[IdleRequestResponse]:
        employee = self._my_employee()
        return [self._idle_response(*row) for row in self.repo.list_idle_requests(
            self.organization_id, status=status, employee_id=employee.id)]

    def list_idle_requests(self, status: IdleRequestStatus | None, employee_id: uuid.UUID | None) -> list[IdleRequestResponse]:
        department_id, employee_id, nothing = self._scope(None, employee_id)
        if nothing:
            return []
        return [self._idle_response(*row) for row in self.repo.list_idle_requests(
            self.organization_id, status=status, department_id=department_id, employee_id=employee_id)]

    def decide_idle_request(self, request_id: uuid.UUID, data: IdleRequestDecision) -> IdleRequestResponse:
        req = self.repo.get_idle_request(self.organization_id, request_id)
        if req is None:
            raise NotFoundError("Request not found")
        employee = self._visible_employee(req.employee_id)  # managers: own department only (404 otherwise)
        if employee.user_id == self.user.id:
            raise ForbiddenError("You cannot decide your own idle time request")
        if req.status != IdleRequestStatus.PENDING:
            raise ConflictError("This request has already been decided")
        event = self.db.get(ActivityStateEvent, req.state_event_id)
        now = self._now()
        note = (data.note or "").strip()
        if data.decision == "APPROVE":
            req.status = IdleRequestStatus.APPROVED
            if event is not None and event.reclassified_to is None:
                self.repo.reclassify_state_event(event, ActivityState.ACTIVE,
                                                 f"Approved by {self.user.email}: {req.reason}"[:200], now)
        else:
            req.status = IdleRequestStatus.REJECTED
        req.decided_by_user_id = self.user.id
        req.decided_at = now
        req.admin_note = note[:500]
        minutes = max(1, round((event.duration_seconds if event else 0) / 60))
        verdict = "approved and counted as work" if req.status == IdleRequestStatus.APPROVED else "rejected and stays idle"
        self.db.add(Notification(
            organization_id=self.organization_id, recipient_user_id=employee.user_id, sender_name=self.user.email,
            title=f"Idle time {req.status.value.lower()}",
            message=f"Your request for {minutes} min of idle time was {verdict}." + (f" Note: {note[:200]}" if note else ""),
            event_type=NotificationEventType.GENERAL, action_url="/me/activity"))
        self.db.commit()
        return self._one_idle_response(req.id)
