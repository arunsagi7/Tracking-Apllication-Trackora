"""HRMS task KPI settings: a manager's manual weekly score and the monthly targets for recurring work.

Scores themselves are never stored; ``app/services/task_kpi_service.py`` works them out from the tasks.
"""

import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import (
    Boolean, CheckConstraint, Date, ForeignKey, ForeignKeyConstraint, Index, Integer, Numeric, String, UniqueConstraint,
    Uuid, func, text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin


class WeeklyKpiOverride(TimestampMixin, Base):
    """A percentage entered by hand that replaces one employee's calculated score for one Monday-start week."""

    __tablename__ = "weekly_kpi_overrides"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_weekly_kpi_overrides_employee_org", ondelete="CASCADE",
        ),
        UniqueConstraint("employee_id", "week_start", name="uq_weekly_kpi_overrides_employee_week"),
        CheckConstraint("percentage >= 0 AND percentage <= 100", name="percentage_range"),
        Index("ix_weekly_kpi_overrides_org_week", "organization_id", "week_start"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    week_start: Mapped[date] = mapped_column(Date)
    percentage: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class RecurringKpiTarget(TimestampMixin, Base):
    """How many recurring occurrences of a project one employee should get approved in one calendar month."""

    __tablename__ = "recurring_kpi_targets"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_recurring_kpi_targets_employee_org", ondelete="CASCADE",
        ),
        CheckConstraint("monthly_target > 0", name="monthly_target_positive"),
        CheckConstraint(
            "incentive_override IS NULL OR (incentive_override >= 0 AND incentive_override <= 100)",
            name="incentive_range",
        ),
        Index("ix_recurring_kpi_targets_org_month", "organization_id", "target_month"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    project_name: Mapped[str] = mapped_column(String(255))
    metric_name: Mapped[str] = mapped_column(String(150))
    target_month: Mapped[date] = mapped_column(Date)  # always the first day of the month
    monthly_target: Mapped[int] = mapped_column(Integer)
    incentive_override: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"))


Index(
    "uq_recurring_kpi_targets_metric_month", RecurringKpiTarget.employee_id,
    func.lower(RecurringKpiTarget.project_name), func.lower(RecurringKpiTarget.metric_name),
    RecurringKpiTarget.target_month, unique=True,
)
