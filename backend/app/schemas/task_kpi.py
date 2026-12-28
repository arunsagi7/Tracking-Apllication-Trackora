"""Task KPI request and response bodies (HRMS weekly KPI and recurring KPI targets)."""

import uuid
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, model_validator

from app.models.enums import UserRole
from app.schemas.common import InputModel

Percentage = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]


class KpiEmployee(BaseModel):
    id: uuid.UUID
    employee_code: str
    name: str
    department_id: uuid.UUID | None
    department: str
    role: UserRole | None


class _KpiTotals(BaseModel):
    assigned_hours: float
    worked_hours: float
    assigned_tasks: int
    completed_tasks: int
    average_rating: float | None
    hours_percentage: float | None
    completion_percentage: float | None
    quality_percentage: float | None


class KpiWeek(_KpiTotals):
    week_start: date
    week_end: date
    rated_tasks: int
    calculated_percentage: float | None
    manual_percentage: float | None
    percentage: float | None
    outcome: Literal["upcoming", "met", "no_data", "missed", "in_progress"]


class KpiMonth(BaseModel):
    month: str
    month_label: str
    average_percentage: float | None
    weeks: list[KpiWeek]


class KpiYearSummary(_KpiTotals):
    kpi_percentage: float | None
    recommended_hike_percentage: int


class NormalWeeklyKpiRow(BaseModel):
    employee: KpiEmployee
    current_week: KpiWeek | None
    year_summary: KpiYearSummary
    months: list[KpiMonth]


class NormalWeeklyKpi(BaseModel):
    data: list[NormalWeeklyKpiRow]
    year: int
    available_years: list[int]


class WeeklyKpiOverrideInput(InputModel):
    employee_id: uuid.UUID
    week_start: date
    percentage: Percentage


class WeeklyKpiOverrideResponse(BaseModel):
    employee_id: uuid.UUID
    week_start: date
    percentage: float


class RecurringKpiTargetCreate(InputModel):
    project_name: Annotated[str, Field(min_length=1, max_length=255)]
    metric_name: Annotated[str, Field(min_length=1, max_length=150)]
    employee_id: uuid.UUID
    target_month: date
    monthly_target: Annotated[int, Field(gt=0, le=1_000_000)]


class RecurringKpiTargetUpdate(InputModel):
    is_active: bool | None = None
    incentive_percentage: Percentage | None = None
    reset_incentive: bool = False

    @model_validator(mode="after")
    def _something_to_change(self) -> "RecurringKpiTargetUpdate":
        if self.is_active is None and self.incentive_percentage is None and not self.reset_incentive:
            raise ValueError("Nothing to change")
        return self


class RecurringKpiMonth(BaseModel):
    target_id: uuid.UUID
    month: str
    month_label: str
    monthly_target: int
    completed_count: int
    score_percentage: float
    incentive_percentage: float
    calculated_incentive_percentage: float
    incentive_is_manual: bool
    is_active: bool
    outcome: Literal["upcoming", "paused", "met", "missed", "in_progress"]


class RecurringKpiGroup(BaseModel):
    id: uuid.UUID
    target_ids: list[uuid.UUID]
    project_name: str
    metric_name: str
    employee: KpiEmployee
    is_active: bool
    target_count: int
    completed_count: int
    score_percentage: float
    status: Literal["Active", "Paused", "Mixed"]
    months: list[RecurringKpiMonth]
