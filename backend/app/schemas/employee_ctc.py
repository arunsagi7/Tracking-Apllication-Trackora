import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any

from pydantic import Field

from app.schemas.common import InputModel, ORMModel


class EmployeeCtcInputs(InputModel):
    current_package: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    expected_package: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    offer_hike_percent: Decimal = Field(ge=0, le=300, max_digits=5, decimal_places=2)
    fixed_gross_annual: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    annual_performance_bonus: Decimal = Field(default=Decimal("0"), ge=0, max_digits=12, decimal_places=2)
    professional_tax_monthly: Decimal = Field(default=Decimal("208.33"), ge=0, max_digits=8, decimal_places=2)
    employee_epf_enabled: bool = True
    employer_epf_enabled: bool = True
    employee_esi_enabled: bool = True
    employer_esi_enabled: bool = True
    include_bonus_in_ctc: bool = True
    statutory_bonus_percent: Decimal = Field(default=Decimal("8.33"), ge=0, le=16.67, max_digits=4, decimal_places=2)
    include_gratuity_in_ctc: bool = True
    include_income_tax: bool = False
    eligible_for_rebate: bool = True
    round_off_annual: Decimal = Field(default=Decimal("0"), ge=0, max_digits=8, decimal_places=2)


class EmployeeCtcResponse(ORMModel):
    employee_id: uuid.UUID
    inputs: EmployeeCtcInputs
    calculation: dict[str, Any]
    updated_at: datetime
