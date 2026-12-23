import uuid
from datetime import date
from typing import TYPE_CHECKING

from sqlalchemy import (
    Date,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    JSON,
    Index,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.base import Base
from app.models.enums import EmploymentStatus, UserRole
from app.models.mixins import TimestampMixin

if TYPE_CHECKING:
    from app.models.department import Department
    from app.models.organization import Organization
    from app.models.user import User


class Employee(TimestampMixin, Base):
    """Employee profile. One per user; always in the same organization as its user/department."""

    __tablename__ = "employees"
    __table_args__ = (
        UniqueConstraint("organization_id", "employee_code", name="uq_employees_org_code"),
        UniqueConstraint("user_id", name="uq_employees_user_id"),
        # Target for composite foreign keys (attendance, sessions) that must stay in one organization.
        UniqueConstraint("id", "organization_id", name="uq_employees_id_org"),
        # Composite foreign keys: the database itself rejects a user or department
        # that belongs to a different organization than the employee.
        ForeignKeyConstraint(
            ["user_id", "organization_id"], ["users.id", "users.organization_id"],
            name="fk_employees_user_org",
        ),
        ForeignKeyConstraint(
            ["department_id", "organization_id"],
            ["departments.id", "departments.organization_id"],
            name="fk_employees_department_org",
        ),
        ForeignKeyConstraint(
            ["reports_to_user_id", "organization_id"],
            ["users.id", "users.organization_id"],
            name="fk_employees_reports_to_org",
        ),
        Index("ix_employees_org_department", "organization_id", "department_id"),
        Index("ix_employees_org_status", "organization_id", "employment_status"),
        Index("ix_employees_org_reports_to", "organization_id", "reports_to_user_id"),
        Index("uq_employees_department_tl_order", "organization_id", "department_id", "team_lead_order", unique=True),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    department_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    reports_to_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    team_lead_order: Mapped[int | None] = mapped_column(Integer)
    employee_code: Mapped[str] = mapped_column(String(50))
    first_name: Mapped[str] = mapped_column(String(100))
    last_name: Mapped[str | None] = mapped_column(String(100))
    designation: Mapped[str | None] = mapped_column(String(120))
    phone: Mapped[str | None] = mapped_column(String(32))
    date_of_joining: Mapped[date | None] = mapped_column(Date)
    employment_status: Mapped[EmploymentStatus] = mapped_column(
        Enum(EmploymentStatus, name="employment_status"), default=EmploymentStatus.ACTIVE
    )
    profile_data: Mapped[dict[str, object]] = mapped_column(JSON, default=dict, nullable=False)

    organization: Mapped["Organization"] = relationship(back_populates="employees")
    user: Mapped["User"] = relationship(back_populates="employee", foreign_keys=[user_id])
    department: Mapped["Department | None"] = relationship(
        back_populates="employees", foreign_keys=[department_id]
    )
    reports_to_user: Mapped["User | None"] = relationship(foreign_keys=[reports_to_user_id])

    @property
    def reports_to_name(self) -> str | None:
        u = self.reports_to_user
        if u is None:
            return None
        if u.employee is not None:
            full = f"{u.employee.first_name} {u.employee.last_name or ''}".strip()
            if full:
                return full
        return u.full_name or u.email

    @property
    def reports_to_role(self) -> UserRole | None:
        return self.reports_to_user.role if self.reports_to_user is not None else None

    @property
    def reports_to_team_lead_order(self) -> int | None:
        reporter = self.reports_to_user
        return reporter.employee.team_lead_order if reporter is not None and reporter.employee is not None else None
