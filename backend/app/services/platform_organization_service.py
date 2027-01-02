"""Service for Platform SUPER_ADMIN organization management."""

import secrets
import string
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core import clock
from app.core.exceptions import BusinessRuleError, ConflictError, NotFoundError
from app.core.security import hash_password
from app.models.attendance import Attendance, BreakSession, OrganizationAttendanceSettings, WorkSession
from app.models.department import Department
from app.models.employee import Employee
from app.models.enums import EmploymentStatus, SessionStatus, UserRole
from app.models.organization import Organization
from app.models.organization_structure_option import OrganizationStructureOption
from app.models.user import User
from app.schemas.platform_organization import (
    AccountHistoryEntry,
    AdminSummary,
    DepartmentSummary,
    PlatformOrganizationCreate,
    PlatformOrganizationCreateResponse,
    PlatformOrganizationDetail,
    PlatformOrganizationItem,
    PlatformOrganizationListResponse,
    PlatformOrgPod,
    PlatformOverviewResponse,
    PlatformSignupDay,
    PlatformOrganizationStatus,
    PlatformOrganizationStatusUpdate,
    PlatformOrganizationSummary,
    PlatformOrganizationUpdate,
)


def _generate_temporary_password(length: int = 16) -> str:
    """Generate a strong random temporary password conforming to Trackora password rules."""
    alphabet = string.ascii_letters + string.digits + "!@#$%^&*"
    chars = [
        secrets.choice(string.ascii_uppercase),
        secrets.choice(string.ascii_lowercase),
        secrets.choice(string.digits),
        secrets.choice("!@#$%^&*"),
    ]
    chars += [secrets.choice(alphabet) for _ in range(length - 4)]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


class PlatformOrganizationService:
    def __init__(self, db: Session) -> None:
        self.db = db

    def _get_admin_for_org(self, org_id: uuid.UUID) -> AdminSummary | None:
        """Find the primary administrator user for an organization."""
        user = (
            self.db.scalars(
                select(User)
                .where(User.organization_id == org_id, User.role.in_([UserRole.ADMIN, UserRole.SUPER_ADMIN]))
                .order_by(User.created_at.asc())
            )
            .first()
        )
        if user is None:
            # Fallback to any first user
            user = self.db.scalars(select(User).where(User.organization_id == org_id).order_by(User.created_at.asc())).first()
        if user is None:
            return None

        # Check for employee profile
        name = None
        phone = None
        if user.employee:
            first = user.employee.first_name or ""
            last = user.employee.last_name or ""
            name = f"{first} {last}".strip() or None
            phone = user.employee.phone

        return AdminSummary(id=user.id, name=name, email=user.email, phone=phone)

    def _get_timezone_for_org(self, org_id: uuid.UUID) -> str:
        settings = self.db.scalar(
            select(OrganizationAttendanceSettings.timezone).where(OrganizationAttendanceSettings.organization_id == org_id)
        )
        return settings or "UTC"

    def list_organizations(
        self,
        search: str | None = None,
        status: str | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> PlatformOrganizationListResponse:
        # Calculate summary metrics across ALL organizations
        total_orgs = self.db.scalar(select(func.count(Organization.id))) or 0
        active_orgs = (
            self.db.scalar(
                select(func.count(Organization.id)).where(
                    Organization.status == "ACTIVE", Organization.is_active.is_(True)
                )
            )
            or 0
        )
        suspended_orgs = (
            self.db.scalar(
                select(func.count(Organization.id)).where(
                    or_(
                        Organization.status == "SUSPENDED",
                        (Organization.is_active.is_(False) & (Organization.status != "PENDING")),
                    )
                )
            )
            or 0
        )
        pending_orgs = (
            self.db.scalar(select(func.count(Organization.id)).where(Organization.status == "PENDING")) or 0
        )

        summary = PlatformOrganizationSummary(
            total_organizations=total_orgs,
            active_organizations=active_orgs,
            suspended_organizations=suspended_orgs,
            pending_organizations=pending_orgs,
        )

        # Base filtered query
        stmt = select(Organization)
        if search:
            term = f"%{search.strip()}%"
            stmt = stmt.where(
                or_(
                    Organization.name.ilike(term),
                    Organization.slug.ilike(term),
                    Organization.email.ilike(term),
                )
            )

        if status:
            upper_status = status.strip().upper()
            if upper_status == "ACTIVE":
                stmt = stmt.where(Organization.status == "ACTIVE", Organization.is_active.is_(True))
            elif upper_status == "SUSPENDED":
                stmt = stmt.where(
                    or_(
                        Organization.status == "SUSPENDED",
                        (Organization.is_active.is_(False) & (Organization.status != "PENDING")),
                    )
                )
            elif upper_status == "PENDING":
                stmt = stmt.where(Organization.status == "PENDING")

        # Total count for filtered query
        count_stmt = select(func.count()).select_from(stmt.subquery())
        filtered_total = self.db.scalar(count_stmt) or 0

        # Paginated fetch
        offset = (page - 1) * page_size
        items = (
            self.db.scalars(
                stmt.order_by(Organization.created_at.desc(), Organization.id).offset(offset).limit(page_size)
            )
            .all()
        )

        # Build response items
        org_items: list[PlatformOrganizationItem] = []
        for org in items:
            emp_count = self.db.scalar(select(func.count(Employee.id)).where(Employee.organization_id == org.id)) or 0
            dept_count = self.db.scalar(select(func.count(Department.id)).where(Department.organization_id == org.id)) or 0
            admin = self._get_admin_for_org(org.id)
            tz = self._get_timezone_for_org(org.id)

            # Normalize display status
            norm_status = org.status or ("ACTIVE" if org.is_active else "SUSPENDED")

            org_items.append(
                PlatformOrganizationItem(
                    id=org.id,
                    name=org.name,
                    slug=org.slug,
                    email=org.email,
                    phone=org.phone,
                    country=org.country,
                    timezone=tz,
                    is_active=org.is_active,
                    status=norm_status,
                    created_at=org.created_at,
                    updated_at=org.updated_at,
                    employee_count=emp_count,
                    department_count=dept_count,
                    admin=admin,
                )
            )

        return PlatformOrganizationListResponse(
            items=org_items,
            total=filtered_total,
            page=page,
            page_size=page_size,
            summary=summary,
        )

    # ---- platform dashboard ------------------------------------------------------------------------------
    def _summary(self) -> PlatformOrganizationSummary:
        total = self.db.scalar(select(func.count(Organization.id))) or 0
        active = self.db.scalar(select(func.count(Organization.id)).where(
            Organization.status == "ACTIVE", Organization.is_active.is_(True))) or 0
        suspended = self.db.scalar(select(func.count(Organization.id)).where(or_(
            Organization.status == "SUSPENDED",
            (Organization.is_active.is_(False) & (Organization.status != "PENDING"))))) or 0
        pending = self.db.scalar(select(func.count(Organization.id)).where(Organization.status == "PENDING")) or 0
        return PlatformOrganizationSummary(total_organizations=total, active_organizations=active,
                                           suspended_organizations=suspended, pending_organizations=pending)

    def overview(self, exclude_organization_id: uuid.UUID | None = None) -> PlatformOverviewResponse:
        """Counts across every organization for the SUPER_ADMIN dashboard. A handful of grouped queries, no N+1.

        ``exclude_organization_id`` leaves the platform's own organization out of the pods (it has no workforce).
        """
        now = datetime.now(UTC)
        recent_cutoff = now - timedelta(hours=24)  # an open session older than a day is stale (closed lazily)

        employees = dict(self.db.execute(
            select(Employee.organization_id, func.count(Employee.id))
            .where(Employee.employment_status != EmploymentStatus.INACTIVE)
            .group_by(Employee.organization_id)).all())
        departments = dict(self.db.execute(
            select(Department.organization_id, func.count(Department.id)).group_by(Department.organization_id)).all())

        open_sessions = (select(WorkSession.id, WorkSession.organization_id)
                         .where(WorkSession.status == SessionStatus.ACTIVE, WorkSession.clock_in_at > recent_cutoff)
                         .subquery())
        on_break_ids = select(BreakSession.work_session_id).where(BreakSession.status == SessionStatus.ACTIVE)
        working = dict(self.db.execute(
            select(open_sessions.c.organization_id, func.count())
            .where(open_sessions.c.id.not_in(on_break_ids))
            .group_by(open_sessions.c.organization_id)).all())
        on_break = self.db.scalar(
            select(func.count()).select_from(open_sessions).where(open_sessions.c.id.in_(on_break_ids))) or 0

        orgs = self.db.scalars(select(Organization)).all()

        def pod(o: Organization) -> PlatformOrgPod:
            return PlatformOrgPod(
                id=o.id, name=o.name, slug=o.slug, status=o.status or ("ACTIVE" if o.is_active else "SUSPENDED"),
                employee_count=employees.get(o.id, 0), department_count=departments.get(o.id, 0),
                working_now=working.get(o.id, 0))

        customer = [o for o in orgs if o.id != exclude_organization_id]
        largest = sorted(customer, key=lambda o: (-employees.get(o.id, 0), o.name.lower()))[:12]
        newest = sorted(customer, key=lambda o: o.created_at, reverse=True)[:5]

        first_day = (now - timedelta(days=13)).date()
        per_day: dict[str, int] = {}
        for o in orgs:
            d = o.created_at.astimezone(UTC).date() if o.created_at.tzinfo else o.created_at.date()
            if d >= first_day:
                per_day[d.isoformat()] = per_day.get(d.isoformat(), 0) + 1
        signups = [PlatformSignupDay(date=(first_day + timedelta(days=i)).isoformat(),
                                     count=per_day.get((first_day + timedelta(days=i)).isoformat(), 0))
                   for i in range(14)]

        return PlatformOverviewResponse(
            summary=self._summary(),
            total_employees=sum(v for k, v in employees.items() if k != exclude_organization_id),
            total_departments=sum(v for k, v in departments.items() if k != exclude_organization_id),
            working_now=sum(v for k, v in working.items() if k != exclude_organization_id),
            on_break_now=on_break,
            organizations=[pod(o) for o in largest],
            signups=signups,
            recent=[pod(o) for o in newest],
        )

    def get_organization(self, organization_id: uuid.UUID) -> PlatformOrganizationDetail:
        org = self.db.get(Organization, organization_id)
        if org is None:
            raise NotFoundError("Organization not found")

        emp_count = self.db.scalar(select(func.count(Employee.id)).where(Employee.organization_id == org.id)) or 0
        dept_count = self.db.scalar(select(func.count(Department.id)).where(Department.organization_id == org.id)) or 0
        admin = self._get_admin_for_org(org.id)
        tz = self._get_timezone_for_org(org.id)

        # Fetch departments with employee counts
        depts_query = self.db.scalars(
            select(Department).where(Department.organization_id == org.id).order_by(Department.name.asc())
        ).all()
        dept_summaries: list[DepartmentSummary] = []
        for d in depts_query:
            d_emp_count = (
                self.db.scalar(
                    select(func.count(Employee.id)).where(
                        Employee.organization_id == org.id, Employee.department_id == d.id
                    )
                )
                or 0
            )
            dept_summaries.append(DepartmentSummary(id=d.id, name=d.name, employee_count=d_emp_count))

        # Check last activity across attendance and sessions
        last_att = self.db.scalar(
            select(func.max(Attendance.updated_at)).where(Attendance.organization_id == org.id)
        )
        last_activity = last_att or org.updated_at

        norm_status = org.status or ("ACTIVE" if org.is_active else "SUSPENDED")

        # Account history
        history = [
            AccountHistoryEntry(
                id=f"evt-{org.id}-created",
                action="ORGANIZATION_CREATED",
                description=f"Organization '{org.name}' ({org.slug}) registered on Trackora platform.",
                timestamp=org.created_at,
                actor="Platform SUPER_ADMIN",
            )
        ]
        if org.updated_at > org.created_at:
            history.append(
                AccountHistoryEntry(
                    id=f"evt-{org.id}-status",
                    action=f"STATUS_{norm_status}",
                    description=f"Organization status set to {norm_status}.",
                    timestamp=org.updated_at,
                    actor="Platform Administrator",
                )
            )

        return PlatformOrganizationDetail(
            id=org.id,
            name=org.name,
            slug=org.slug,
            email=org.email,
            phone=org.phone,
            country=org.country,
            timezone=tz,
            is_active=org.is_active,
            status=norm_status,
            created_at=org.created_at,
            updated_at=org.updated_at,
            employee_count=emp_count,
            department_count=dept_count,
            admin=admin,
            departments=dept_summaries,
            last_activity_at=last_activity,
            account_history=history,
        )

    def create_organization(self, data: PlatformOrganizationCreate) -> PlatformOrganizationCreateResponse:
        # Check slug uniqueness
        existing_slug = self.db.scalar(select(Organization.id).where(Organization.slug == data.slug))
        if existing_slug:
            raise ConflictError(f"Organization slug '{data.slug}' is already taken.")

        # Determine active status
        is_active = data.status == PlatformOrganizationStatus.ACTIVE

        # Generate temporary credentials for initial organization admin
        temp_password = _generate_temporary_password(16)
        pw_hash = hash_password(temp_password)

        try:
            # 1. Create Organization
            org = Organization(
                name=data.name,
                slug=data.slug,
                email=data.email,
                phone=data.phone,
                country=data.country,
                status=data.status.value,
                is_active=is_active,
            )
            self.db.add(org)
            self.db.flush()

            for category, names in {
                "ROLE": ["Employee", "Consultant", "Team Lead", "Manager"],
                "BUSINESS_UNIT": ["Superbae", "Billiontag"],
                "FUNCTION": ["Revenue", "Production"],
            }.items():
                self.db.add_all([
                    OrganizationStructureOption(organization_id=org.id, category=category, name=name)
                    for name in names
                ])

            # 2. Create Initial Admin User
            user = User(
                organization_id=org.id,
                email=data.admin_email,
                password_hash=pw_hash,
                role=UserRole.ADMIN,
                # Always active: while the organization is PENDING or SUSPENDED, login is already refused at the
                # organization level. Creating the user disabled meant activating the organization later left
                # the admin locked out for good.
                is_active=True,
                # The platform owner vouches for this address and hands over the temporary password, as on the
                # Admins page. Without this, REQUIRE_EMAIL_VERIFICATION locks the new admin out.
                email_verified_at=clock.utcnow(),
            )
            self.db.add(user)
            self.db.flush()

            # 3. Create Employee profile for Initial Admin
            parts = data.admin_full_name.strip().split(maxsplit=1)
            first_name = parts[0]
            last_name = parts[1] if len(parts) > 1 else ""

            emp = Employee(
                organization_id=org.id,
                user_id=user.id,
                employee_code="EMP-001",
                first_name=first_name,
                last_name=last_name,
                phone=data.admin_phone,
                designation="Organization Administrator",
                employment_status=EmploymentStatus.ACTIVE,
            )
            self.db.add(emp)

            # 4. Create Organization Attendance Settings with configured timezone
            att_settings = OrganizationAttendanceSettings(
                organization_id=org.id,
                timezone=data.timezone or "UTC",
            )
            self.db.add(att_settings)

            self.db.commit()
            self.db.refresh(org)
            self.db.refresh(user)

        except Exception:
            self.db.rollback()
            raise

        admin_summary = AdminSummary(
            id=user.id,
            name=data.admin_full_name,
            email=data.admin_email,
            phone=data.admin_phone,
        )

        item = PlatformOrganizationItem(
            id=org.id,
            name=org.name,
            slug=org.slug,
            email=org.email,
            phone=org.phone,
            country=org.country,
            timezone=data.timezone or "UTC",
            is_active=org.is_active,
            status=org.status,
            created_at=org.created_at,
            updated_at=org.updated_at,
            employee_count=1,
            department_count=0,
            admin=admin_summary,
        )

        return PlatformOrganizationCreateResponse(
            organization=item,
            temporary_password=temp_password,
        )

    def update_organization(
        self, organization_id: uuid.UUID, data: PlatformOrganizationUpdate
    ) -> PlatformOrganizationItem:
        org = self.db.get(Organization, organization_id)
        if org is None:
            raise NotFoundError("Organization not found")

        if data.name is not None:
            org.name = data.name
        if data.email is not None:
            org.email = data.email
        if data.phone is not None:
            org.phone = data.phone
        if data.country is not None:
            org.country = data.country

        if data.timezone is not None:
            settings = self.db.scalar(
                select(OrganizationAttendanceSettings).where(
                    OrganizationAttendanceSettings.organization_id == org.id
                )
            )
            if settings:
                settings.timezone = data.timezone
            else:
                self.db.add(
                    OrganizationAttendanceSettings(organization_id=org.id, timezone=data.timezone)
                )

        self.db.commit()
        self.db.refresh(org)

        emp_count = self.db.scalar(select(func.count(Employee.id)).where(Employee.organization_id == org.id)) or 0
        dept_count = self.db.scalar(select(func.count(Department.id)).where(Department.organization_id == org.id)) or 0
        admin = self._get_admin_for_org(org.id)
        tz = self._get_timezone_for_org(org.id)

        norm_status = org.status or ("ACTIVE" if org.is_active else "SUSPENDED")

        return PlatformOrganizationItem(
            id=org.id,
            name=org.name,
            slug=org.slug,
            email=org.email,
            phone=org.phone,
            country=org.country,
            timezone=tz,
            is_active=org.is_active,
            status=norm_status,
            created_at=org.created_at,
            updated_at=org.updated_at,
            employee_count=emp_count,
            department_count=dept_count,
            admin=admin,
        )

    def update_organization_status(
        self, organization_id: uuid.UUID, data: PlatformOrganizationStatusUpdate
    ) -> PlatformOrganizationItem:
        org = self.db.get(Organization, organization_id)
        if org is None:
            raise NotFoundError("Organization not found")

        if org.slug == "platform" and data.status == PlatformOrganizationStatus.SUSPENDED:
            raise BusinessRuleError("The root platform organization cannot be suspended.")

        was_pending = org.status == PlatformOrganizationStatus.PENDING.value
        org.status = data.status.value
        is_active = data.status == PlatformOrganizationStatus.ACTIVE
        org.is_active = is_active

        if is_active and was_pending:
            # First activation of an organization created as PENDING. Older versions created its users and
            # employees disabled; nobody in a pending organization could have disabled anyone on purpose, so
            # enable them all.
            for u in self.db.scalars(select(User).where(User.organization_id == org.id, User.is_active.is_(False))):
                u.is_active = True
            for e in self.db.scalars(select(Employee).where(
                Employee.organization_id == org.id, Employee.employment_status == EmploymentStatus.INACTIVE
            )):
                e.employment_status = EmploymentStatus.ACTIVE

        if not is_active:
            # Bump token version of all users in this org so any active access tokens are invalidated immediately
            users = self.db.scalars(select(User).where(User.organization_id == org.id)).all()
            for u in users:
                u.token_version += 1

        self.db.commit()
        self.db.refresh(org)

        emp_count = self.db.scalar(select(func.count(Employee.id)).where(Employee.organization_id == org.id)) or 0
        dept_count = self.db.scalar(select(func.count(Department.id)).where(Department.organization_id == org.id)) or 0
        admin = self._get_admin_for_org(org.id)
        tz = self._get_timezone_for_org(org.id)

        return PlatformOrganizationItem(
            id=org.id,
            name=org.name,
            slug=org.slug,
            email=org.email,
            phone=org.phone,
            country=org.country,
            timezone=tz,
            is_active=org.is_active,
            status=org.status,
            created_at=org.created_at,
            updated_at=org.updated_at,
            employee_count=emp_count,
            department_count=dept_count,
            admin=admin,
        )
