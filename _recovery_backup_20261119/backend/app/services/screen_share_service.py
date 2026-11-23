"""Consent-based live screen sharing: the request lifecycle, authorization and the audit trail.

Rules enforced here, never trusted from a client:
* the organization and the acting user come from the access token;
* only ADMIN / SUPER_ADMIN (whole organization) and MANAGER (own department only) may ask, never for themselves;
* a request needs an employee who is clocked in, not on a break, has accepted the CURRENT monitoring policy and
  whose desktop app is online;
* only the employee can approve, and only the employee gets a publish token, and only after approving. There is no
  admin override. A viewer token exists only for the requester, and only while the share is approved or active;
* a request ends on: employee stop, admin stop, clock-out, break, logout, account disabled, no heartbeat (e.g. the
  access token expired or the app died), or the maximum duration. LiveKit rooms are deleted when it ends.
Nothing is recorded: only who asked, the answer and the start/end times are stored.
"""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import clock, monitoring_policy as policy
from app.core.config import get_settings
from app.core.exceptions import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.integrations import livekit
from app.models.activity import MonitoringPolicyAcceptance
from app.models.attendance import Attendance, BreakSession, WorkSession
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, SessionStatus, UserRole
from app.models.screen_share import OPEN_STATUSES, DesktopPresence, ScreenShareAuditEvent, ScreenShareRequest
from app.models.user import User
from app.repositories.attendance_repository import AttendanceRepository
from app.schemas.screen_share import (
    AuditEventOut, Heartbeat, MonitorList, MonitorRow, MyPending, PendingForEmployee, PublisherToken,
    ShareRequestOut, ViewerToken,
)
from app.services import attendance_rules as rules_lib
from app.services.access_policy import manager_department_id
from app.services.session_maintenance import close_stale_sessions, start_of_local_day

ADMIN_ROLES = (UserRole.SUPER_ADMIN, UserRole.ADMIN)
REJECTED_VISIBLE = timedelta(minutes=10)   # "Request Rejected" stays on the list for a while


def employee_name(e: Employee) -> str:
    return f"{e.first_name} {e.last_name or ''}".strip()


class ScreenShareService:
    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user
        self.organization_id = user.organization_id
        self.settings = get_settings()
        self.attendance = AttendanceRepository(db)

    # ---- helpers --------------------------------------------------------------------
    def _now(self) -> datetime:
        return clock.utcnow()

    def _audit(self, req: ScreenShareRequest, event: str, actor: User | None, detail: str | None = None) -> None:
        self.db.add(ScreenShareAuditEvent(
            organization_id=req.organization_id, request_id=req.id, employee_id=req.employee_id,
            actor_user_id=actor.id if actor else None, event_type=event, detail=detail, occurred_at=self._now(),
        ))

    def _finish(self, req: ScreenShareRequest, status: str, reason: str, actor: User | None) -> None:
        """Close a request exactly once. Rooms that may have participants are deleted (kill switch)."""
        if req.status not in OPEN_STATUSES:
            return
        had_room = req.status in ("APPROVED", "ACTIVE")
        req.status, req.end_reason, req.ended_at = status, reason, self._now()
        self._audit(req, status, actor, reason)
        self.db.flush()
        if had_room and self.settings.livekit_configured:
            livekit.delete_room(req.room_name)

    def _my_employee(self) -> Employee:
        employee = self.user.employee
        if employee is None:
            raise BusinessRuleError("This account has no employee profile")
        if employee.employment_status == EmploymentStatus.INACTIVE:
            raise ForbiddenError("Inactive employees cannot share their screen")
        return employee

    def _policy_accepted(self, employee_id: uuid.UUID) -> bool:
        return self.db.scalar(select(MonitoringPolicyAcceptance.id).where(
            MonitoringPolicyAcceptance.organization_id == self.organization_id,
            MonitoringPolicyAcceptance.employee_id == employee_id,
            MonitoringPolicyAcceptance.policy_version == policy.POLICY_VERSION)) is not None

    def _get(self, request_id: uuid.UUID) -> ScreenShareRequest:
        req = self.db.scalar(select(ScreenShareRequest).where(
            ScreenShareRequest.id == request_id, ScreenShareRequest.organization_id == self.organization_id).with_for_update())
        if req is None:
            raise NotFoundError("Screen-share request not found")
        return req

    def _out(self, req: ScreenShareRequest) -> ShareRequestOut:
        return ShareRequestOut.model_validate(req)

    # ---- sweeping (lazy expiry: runs before every read or change) ----------------------
    def sweep(self, employee_id: uuid.UUID | None = None) -> None:
        now = self._now()
        stmt = select(ScreenShareRequest).where(
            ScreenShareRequest.organization_id == self.organization_id, ScreenShareRequest.status.in_(OPEN_STATUSES)
        ).with_for_update()
        if employee_id is not None:
            stmt = stmt.where(ScreenShareRequest.employee_id == employee_id)
        reqs = self.db.scalars(stmt).all()
        if not reqs:
            return
        rules = rules_lib.rules_from_settings(self.attendance.get_settings(self.organization_id))
        close_stale_sessions(self.db, self.organization_id, rules, now, employee_id=employee_id)
        timeout = timedelta(seconds=self.settings.SCREEN_SHARE_HEARTBEAT_TIMEOUT_SECONDS)
        longest = timedelta(minutes=self.settings.SCREEN_SHARE_MAX_MINUTES)
        for req in reqs:
            session = self.db.get(WorkSession, req.work_session_id)
            employee = self.db.get(Employee, req.employee_id)
            ended_session = session is None or session.status != SessionStatus.ACTIVE
            on_break = (not ended_session) and self.attendance.active_break(session.id) is not None
            disabled = employee is None or employee.employment_status == EmploymentStatus.INACTIVE or not employee.user.is_active
            open_end = "EXPIRED" if req.status == "PENDING" else "ENDED"
            if disabled:
                self._finish(req, open_end, "ACCOUNT_DISABLED", None)
            elif ended_session:
                self._finish(req, open_end, "CLOCK_OUT", None)
            elif on_break and req.status != "PENDING":
                self._finish(req, "ENDED", "BREAK_STARTED", None)
            elif req.status == "PENDING" and req.expires_at <= now:
                self._finish(req, "EXPIRED", "NO_RESPONSE", None)
            elif req.status == "APPROVED" and req.expires_at <= now:
                self._finish(req, "EXPIRED", "NOT_STARTED", None)
            elif req.status == "ACTIVE" and req.last_heartbeat_at is not None and now - req.last_heartbeat_at > timeout:
                self._finish(req, "ENDED", "HEARTBEAT_LOST", None)
            elif req.status == "ACTIVE" and req.started_at is not None and now - req.started_at > longest:
                self._finish(req, "ENDED", "MAX_DURATION", None)
        self.db.commit()

    def end_open_for_employee(self, employee_id: uuid.UUID, reason: str) -> None:
        """Called by clock-out, break start and logout so a share never outlives them."""
        reqs = self.db.scalars(select(ScreenShareRequest).where(
            ScreenShareRequest.organization_id == self.organization_id, ScreenShareRequest.employee_id == employee_id,
            ScreenShareRequest.status.in_(OPEN_STATUSES)).with_for_update()).all()
        for req in reqs:
            self._finish(req, "EXPIRED" if req.status == "PENDING" else "ENDED", reason, None)

    # ---- admin / manager side -----------------------------------------------------------
    def _scope_employee(self, employee_id: uuid.UUID) -> Employee:
        employee = self.db.scalar(select(Employee).where(Employee.id == employee_id, Employee.organization_id == self.organization_id))
        if employee is None:
            raise NotFoundError("Employee not found")
        if employee.user_id == self.user.id:
            raise ForbiddenError("You cannot request to view your own screen")
        if self.user.role in ADMIN_ROLES:
            return employee
        if self.user.role == UserRole.MANAGER:
            dept = manager_department_id(self.user)
            if dept is not None and employee.department_id == dept:
                return employee
            raise ForbiddenError("Managers can only request screen sharing for employees of their own department")
        raise ForbiddenError("You do not have permission to perform this action")

    def _online(self, employee_id: uuid.UUID, now: datetime) -> bool:
        seen = self.db.scalar(select(DesktopPresence.last_seen_at).where(DesktopPresence.employee_id == employee_id))
        return seen is not None and now - seen <= timedelta(seconds=self.settings.SCREEN_SHARE_ONLINE_SECONDS)

    def list_employees(self) -> MonitorList:
        if self.user.role not in (*ADMIN_ROLES, UserRole.MANAGER):
            raise ForbiddenError("You do not have permission to perform this action")
        self.sweep()
        now = self._now()
        rules = rules_lib.rules_from_settings(self.attendance.get_settings(self.organization_id))
        day_start = start_of_local_day(now, rules)
        stmt = select(Employee).where(Employee.organization_id == self.organization_id,
                                      Employee.employment_status != EmploymentStatus.INACTIVE,
                                      Employee.user_id != self.user.id).order_by(Employee.first_name, Employee.last_name)
        if self.user.role == UserRole.MANAGER:
            dept = manager_department_id(self.user)
            stmt = stmt.where(Employee.department_id == dept) if dept else stmt.where(False)
        employees = self.db.scalars(stmt).all()
        ids = [e.id for e in employees]
        depts = {d.id: d.name for d in self.db.scalars(select(Department).where(Department.organization_id == self.organization_id))}
        sessions: dict[uuid.UUID, WorkSession] = {}   # the latest session that started today (or is still open)
        for s in self.db.scalars(select(WorkSession).where(
                WorkSession.organization_id == self.organization_id, WorkSession.employee_id.in_(ids),
                (WorkSession.clock_in_at >= day_start) | (WorkSession.status == SessionStatus.ACTIVE)).order_by(WorkSession.clock_in_at)):
            sessions[s.employee_id] = s
        breaking = {b.work_session_id for b in self.db.scalars(select(BreakSession).where(
            BreakSession.organization_id == self.organization_id, BreakSession.status == SessionStatus.ACTIVE))}
        presence = {p.employee_id: p.last_seen_at for p in self.db.scalars(select(DesktopPresence).where(DesktopPresence.organization_id == self.organization_id))}
        accepted = set(self.db.scalars(select(MonitoringPolicyAcceptance.employee_id).where(
            MonitoringPolicyAcceptance.organization_id == self.organization_id,
            MonitoringPolicyAcceptance.policy_version == policy.POLICY_VERSION)))
        att = {a.employee_id: a for a in self.db.scalars(select(Attendance).where(
            Attendance.organization_id == self.organization_id, Attendance.attendance_date == now.astimezone(rules.tz).date()))}
        latest: dict[uuid.UUID, ScreenShareRequest] = {}
        for r in self.db.scalars(select(ScreenShareRequest).where(
                ScreenShareRequest.organization_id == self.organization_id, ScreenShareRequest.employee_id.in_(ids),
                ScreenShareRequest.requested_at >= now - timedelta(days=1)).order_by(ScreenShareRequest.requested_at)):
            latest[r.employee_id] = r
        online_window = timedelta(seconds=self.settings.SCREEN_SHARE_ONLINE_SECONDS)
        rows: list[MonitorRow] = []
        for e in employees:
            s = sessions.get(e.id)
            wstatus = "NONE" if s is None else ("ENDED" if s.status != SessionStatus.ACTIVE else ("ON_BREAK" if s.id in breaking else "WORKING"))
            online = e.id in presence and now - presence[e.id] <= online_window
            r = latest.get(e.id)
            if r is not None and r.status == "ACTIVE":
                state = "SHARING"
            elif r is not None and r.status in ("PENDING", "APPROVED"):
                state = "REQUEST_PENDING"
            elif r is not None and r.status == "REJECTED" and r.ended_at and now - r.ended_at <= REJECTED_VISIBLE and wstatus == "WORKING":
                state = "REQUEST_REJECTED"
            elif wstatus == "ENDED":
                state = "SESSION_ENDED"
            elif wstatus == "WORKING" and online:
                state = "WORKING"
            else:
                state = "OFFLINE"
            why = None
            if wstatus == "NONE":
                why = "Not clocked in today"
            elif wstatus == "ENDED":
                why = "The work session has ended"
            elif wstatus == "ON_BREAK":
                why = "On a break"
            elif not online:
                why = "The employee's desktop app is offline, so live sharing cannot start"
            elif e.id not in accepted:
                why = "The employee has not accepted the updated monitoring policy"
            elif state in ("REQUEST_PENDING", "SHARING"):
                why = "A request is already open"
            rows.append(MonitorRow(
                employee_id=e.id, employee_code=e.employee_code, employee_name=employee_name(e),
                department=depts.get(e.department_id) if e.department_id else None,
                attendance_status=att[e.id].status.value if e.id in att else None, work_session_status=wstatus,
                online=online, state=state, request_id=r.id if r and state in ("REQUEST_PENDING", "SHARING", "REQUEST_REJECTED") else None,
                request_status=r.status if r else None, end_reason=r.end_reason if r else None,
                can_request=why is None and self.settings.livekit_configured,
                cannot_request_reason=why if why else (None if self.settings.livekit_configured else "Live sharing is not configured on this server"),
            ))
        return MonitorList(configured=self.settings.livekit_configured, online_count=sum(1 for r in rows if r.online),
                           sharing_count=sum(1 for r in rows if r.state == "SHARING"), items=rows)

    def create_request(self, employee_id: uuid.UUID) -> ShareRequestOut:
        employee = self._scope_employee(employee_id)
        livekit._require()  # 503 when LiveKit is not configured
        self.sweep(employee.id)
        now = self._now()
        if employee.employment_status == EmploymentStatus.INACTIVE:
            raise BusinessRuleError("This employee is inactive")
        if not self._policy_accepted(employee.id):
            raise BusinessRuleError("The employee has not accepted the updated monitoring policy yet")
        session = self.attendance.active_session(employee.id)
        if session is None:
            raise BusinessRuleError("The employee is not clocked in, so live sharing cannot start")
        if self.attendance.active_break(session.id) is not None:
            raise BusinessRuleError("The employee is on a break")
        if not self._online(employee.id, now):
            raise BusinessRuleError("The employee's desktop app is offline, so live sharing cannot start")
        req = ScreenShareRequest(
            organization_id=self.organization_id, employee_id=employee.id, work_session_id=session.id,
            requested_by_user_id=self.user.id, status="PENDING", room_name=f"ss-{uuid.uuid4().hex}",
            requested_at=now, expires_at=now + timedelta(seconds=self.settings.SCREEN_SHARE_REQUEST_TTL_SECONDS))
        try:
            with self.db.begin_nested():
                self.db.add(req)
                self.db.flush()
        except IntegrityError as exc:
            raise ConflictError("There is already an open screen-sharing request for this employee") from exc
        self._audit(req, "REQUESTED", self.user)
        self.db.commit()
        return self._out(req)

    def _can_see(self, req: ScreenShareRequest) -> None:
        if self.user.role in ADMIN_ROLES:
            return
        if self.user.role == UserRole.MANAGER and req.requested_by_user_id == self.user.id:
            return
        raise NotFoundError("Screen-share request not found")

    def get_request(self, request_id: uuid.UUID) -> ShareRequestOut:
        self.sweep()
        req = self._get(request_id)
        self._can_see(req)
        return self._out(req)

    def viewer_token(self, request_id: uuid.UUID) -> ViewerToken:
        self.sweep()
        req = self._get(request_id)
        if req.requested_by_user_id != self.user.id:
            raise NotFoundError("Screen-share request not found")
        self._scope_employee(req.employee_id)  # still allowed to see this employee (role or department may have changed)
        if req.status not in ("APPROVED", "ACTIVE"):
            raise BusinessRuleError("The employee has not approved this request, or sharing has ended")
        ttl = self.settings.SCREEN_SHARE_TOKEN_TTL_SECONDS
        token = livekit.viewer_token(req.room_name, f"viewer-{self.user.id}", self.user.email, ttl)
        self._audit(req, "VIEWER_JOINED", self.user)
        self.db.commit()
        return ViewerToken(url=livekit.public_url(), token=token, room=req.room_name, expires_in=ttl, request=self._out(req))

    def stop_request(self, request_id: uuid.UUID) -> ShareRequestOut:
        self.sweep()
        req = self._get(request_id)
        self._can_see(req)
        if req.status in OPEN_STATUSES:
            self._finish(req, "CANCELLED" if req.status == "PENDING" else "ENDED",
                         "ADMIN_CANCELLED" if req.status == "PENDING" else "ADMIN_STOPPED", self.user)
            self.db.commit()
        return self._out(req)

    def audit_log(self, page: int, page_size: int, employee_id: uuid.UUID | None) -> tuple[list[AuditEventOut], int]:
        if self.user.role not in ADMIN_ROLES:
            raise ForbiddenError("Only administrators can read the screen-sharing audit log")
        base = select(ScreenShareAuditEvent).where(ScreenShareAuditEvent.organization_id == self.organization_id)
        if employee_id:
            base = base.where(ScreenShareAuditEvent.employee_id == employee_id)
        total = self.db.scalar(select(func.count()).select_from(base.subquery())) or 0
        rows = self.db.scalars(base.order_by(ScreenShareAuditEvent.occurred_at.desc(), ScreenShareAuditEvent.id)
                               .offset((page - 1) * page_size).limit(page_size)).all()
        names = {e.id: employee_name(e) for e in self.db.scalars(select(Employee).where(
            Employee.organization_id == self.organization_id, Employee.id.in_({r.employee_id for r in rows} or {uuid.uuid4()})))}
        users = {u.id: u.email for u in self.db.scalars(select(User).where(
            User.organization_id == self.organization_id, User.id.in_({r.actor_user_id for r in rows if r.actor_user_id} or {uuid.uuid4()})))}
        return [AuditEventOut(id=r.id, request_id=r.request_id, employee_id=r.employee_id, employee_name=names.get(r.employee_id, "?"),
                              actor_user_id=r.actor_user_id, actor_name=users.get(r.actor_user_id) if r.actor_user_id else None,
                              event_type=r.event_type, detail=r.detail, occurred_at=r.occurred_at) for r in rows], total

    # ---- employee (desktop app) side -----------------------------------------------------
    def my_pending(self) -> MyPending:
        employee = self._my_employee()
        now = self._now()
        self.db.execute(pg_insert(DesktopPresence).values(employee_id=employee.id, organization_id=self.organization_id, last_seen_at=now)
                        .on_conflict_do_update(index_elements=[DesktopPresence.employee_id], set_={"last_seen_at": now}))
        self.db.commit()
        self.sweep(employee.id)
        req = self.db.scalar(select(ScreenShareRequest).where(
            ScreenShareRequest.organization_id == self.organization_id, ScreenShareRequest.employee_id == employee.id,
            ScreenShareRequest.status == "PENDING"))
        out = None
        if req is not None:
            who = self.db.get(User, req.requested_by_user_id)
            out = PendingForEmployee(id=req.id, status=req.status, requested_by_name=who.email if who else "An administrator",
                                     requested_by_role=who.role.value if who else "ADMIN", requested_at=req.requested_at, expires_at=req.expires_at)
        return MyPending(configured=self.settings.livekit_configured, server_time=now, request=out)

    def _mine(self, request_id: uuid.UUID) -> ScreenShareRequest:
        employee = self._my_employee()
        req = self._get(request_id)
        if req.employee_id != employee.id:
            raise NotFoundError("Screen-share request not found")  # someone else's request looks like it does not exist
        return req

    def approve(self, request_id: uuid.UUID) -> PublisherToken:
        employee = self._my_employee()
        self.sweep(employee.id)
        req = self._mine(request_id)
        if req.status != "PENDING":
            raise ConflictError("This request is no longer waiting for your answer")
        if not self._policy_accepted(employee.id):
            raise ForbiddenError("Accept the updated monitoring policy before sharing your screen")
        session = self.attendance.active_session(employee.id)
        if session is None or session.id != req.work_session_id:
            raise BusinessRuleError("You are not clocked in")
        if self.attendance.active_break(session.id) is not None:
            raise BusinessRuleError("You are on a break")
        now = self._now()
        req.status, req.responded_at, req.policy_version = "APPROVED", now, policy.POLICY_VERSION
        req.expires_at = now + timedelta(seconds=self.settings.SCREEN_SHARE_REQUEST_TTL_SECONDS)  # time left to start
        self._audit(req, "APPROVED", self.user)
        ttl = self.settings.SCREEN_SHARE_TOKEN_TTL_SECONDS
        token = livekit.publisher_token(req.room_name, f"employee-{employee.id}", employee_name(employee), ttl)
        self.db.commit()
        return PublisherToken(url=livekit.public_url(), token=token, room=req.room_name, expires_in=ttl, request=self._out(req))

    def reject(self, request_id: uuid.UUID) -> ShareRequestOut:
        self._my_employee()
        req = self._mine(request_id)
        if req.status != "PENDING":
            raise ConflictError("This request is no longer waiting for your answer")
        req.responded_at = self._now()
        self._finish(req, "REJECTED", "EMPLOYEE_REJECTED", self.user)
        self.db.commit()
        return self._out(req)

    def started(self, request_id: uuid.UUID) -> ShareRequestOut:
        self._my_employee()
        req = self._mine(request_id)
        if req.status != "APPROVED":
            raise ConflictError("Sharing was not approved, or has already ended")
        now = self._now()
        req.status, req.started_at, req.last_heartbeat_at = "ACTIVE", now, now
        self._audit(req, "STARTED", self.user)
        self.db.commit()
        return self._out(req)

    def heartbeat(self, request_id: uuid.UUID) -> Heartbeat:
        employee = self._my_employee()
        now = self._now()
        self.db.execute(pg_insert(DesktopPresence).values(employee_id=employee.id, organization_id=self.organization_id, last_seen_at=now)
                        .on_conflict_do_update(index_elements=[DesktopPresence.employee_id], set_={"last_seen_at": now}))
        self.sweep(employee.id)
        req = self._mine(request_id)
        if req.status == "ACTIVE":
            req.last_heartbeat_at = now
            self.db.commit()
        return Heartbeat(status=req.status, keep_sharing=req.status in ("APPROVED", "ACTIVE"), end_reason=req.end_reason)

    def stop(self, request_id: uuid.UUID) -> ShareRequestOut:
        self._my_employee()
        req = self._mine(request_id)
        if req.status in OPEN_STATUSES:
            self._finish(req, "ENDED", "EMPLOYEE_STOPPED", self.user)
            self.db.commit()
        return self._out(req)
