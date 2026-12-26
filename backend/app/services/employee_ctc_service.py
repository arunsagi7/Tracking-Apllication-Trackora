import uuid
import json
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import NotFoundError
from app.models.employee import Employee
from app.models.employee_ctc import EmployeeCtc
from app.models.enums import UserRole
from app.models.user import User
from app.schemas.employee_ctc import EmployeeCtcInputs

CENT = Decimal("0.01")
TWELVE = Decimal("12")


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def slab_tax(taxable_income: Decimal) -> Decimal:
    slabs = (
        (Decimal("0"), Decimal("400000"), Decimal("0")),
        (Decimal("400000"), Decimal("800000"), Decimal("0.05")),
        (Decimal("800000"), Decimal("1200000"), Decimal("0.10")),
        (Decimal("1200000"), Decimal("1600000"), Decimal("0.15")),
        (Decimal("1600000"), Decimal("2000000"), Decimal("0.20")),
        (Decimal("2000000"), Decimal("2400000"), Decimal("0.25")),
        (Decimal("2400000"), Decimal("Infinity"), Decimal("0.30")),
    )
    return sum(
        (max(Decimal("0"), min(taxable_income, upper) - lower) * rate for lower, upper, rate in slabs),
        Decimal("0"),
    )


def calculate_employee_ctc(inputs: EmployeeCtcInputs) -> dict[str, dict[str, Decimal]]:
    current = inputs.current_package
    expected = inputs.expected_package
    offered = current * (Decimal("1") + inputs.offer_hike_percent / Decimal("100"))
    performance_allowance = max(Decimal("0"), expected - offered)
    final_offered = offered + performance_allowance + inputs.annual_performance_bonus

    # Match the Employee Input sheet: C14 (fixed gross + linked allowance) is the
    # base for its 50/25/25 split, then the allowance is added again in the earnings total.
    salary_component_base = inputs.fixed_gross_annual + performance_allowance
    annual_basic = salary_component_base * Decimal("0.50")
    annual_hra = salary_component_base * Decimal("0.25")
    annual_flexi = salary_component_base - annual_basic - annual_hra
    monthly_basic = annual_basic / TWELVE
    annual_earnings = salary_component_base + performance_allowance
    monthly_earnings = annual_earnings / TWELVE
    esi_applies = monthly_earnings <= Decimal("21000")

    employee_epf = min(monthly_basic * Decimal("0.12"), Decimal("3000")) * TWELVE if inputs.employee_epf_enabled else Decimal("0")
    employer_epf = min(monthly_basic * Decimal("0.13"), Decimal("3250")) * TWELVE if inputs.employer_epf_enabled else Decimal("0")
    employee_esi = monthly_earnings * Decimal("0.0075") * TWELVE if inputs.employee_esi_enabled and esi_applies else Decimal("0")
    employer_esi = monthly_earnings * Decimal("0.0325") * TWELVE if inputs.employer_esi_enabled and esi_applies else Decimal("0")
    statutory_bonus = (
        annual_basic * inputs.statutory_bonus_percent / Decimal("100")
        if inputs.include_bonus_in_ctc and monthly_basic <= Decimal("21000") else Decimal("0")
    )
    gratuity = annual_basic * Decimal("0.0481") if inputs.include_gratuity_in_ctc else Decimal("0")

    taxable_income = max(Decimal("0"), salary_component_base - Decimal("75000"))
    tax_before_rebate = slab_tax(taxable_income)
    rebate = Decimal("0")
    if inputs.eligible_for_rebate:
        if taxable_income <= Decimal("1200000"):
            rebate = min(tax_before_rebate, Decimal("60000"))
        # The Employee Input sheet applies the rebate only at or below ₹12 lakh.
        # It does not apply marginal relief above that threshold.
    tax_after_rebate = max(Decimal("0"), tax_before_rebate - rebate)
    annual_tax = (tax_after_rebate * Decimal("1.04")) if inputs.include_income_tax else Decimal("0")
    monthly_tds = annual_tax / TWELVE

    employee_deductions = employee_epf + employee_esi + inputs.professional_tax_monthly * TWELVE + annual_tax
    employer_benefits = employer_epf + employer_esi + statutory_bonus + gratuity
    total_ctc = annual_earnings + inputs.annual_performance_bonus + employer_benefits + inputs.round_off_annual
    monthly_take_home = monthly_earnings - employee_epf / TWELVE - employee_esi / TWELVE - inputs.professional_tax_monthly - monthly_tds

    def annual_monthly(annual: Decimal) -> dict[str, Decimal]:
        return {"annual": money(annual), "monthly": money(annual / TWELVE)}

    return {
        "summary": {
            "offered_package": money(offered),
            "performance_linked_allowance": money(performance_allowance),
            "final_offered_package": money(final_offered),
            "annual_ctc": money(total_ctc),
            "monthly_ctc": money(total_ctc / TWELVE),
            "monthly_take_home": money(monthly_take_home),
        },
        "earnings": {
            "basic": annual_monthly(annual_basic),
            "hra": annual_monthly(annual_hra),
            "flexi_allowance": annual_monthly(annual_flexi),
            "fixed_gross": annual_monthly(salary_component_base),
            "performance_linked_allowance": annual_monthly(performance_allowance),
            "total_gross_earnings": annual_monthly(annual_earnings),
            "annual_performance_bonus": annual_monthly(inputs.annual_performance_bonus),
        },
        "employee_deductions": {
            "epf": annual_monthly(employee_epf),
            "esi": annual_monthly(employee_esi),
            "professional_tax": annual_monthly(inputs.professional_tax_monthly * TWELVE),
            "income_tax": annual_monthly(annual_tax),
            "total": annual_monthly(employee_deductions),
        },
        "employer_contributions": {
            "epf": annual_monthly(employer_epf),
            "esi": annual_monthly(employer_esi),
            "statutory_bonus": annual_monthly(statutory_bonus),
            "gratuity": annual_monthly(gratuity),
            "round_off": annual_monthly(inputs.round_off_annual),
            "total": annual_monthly(employer_benefits + inputs.round_off_annual),
        },
        "tax": {
            "taxable_income": money(taxable_income),
            "tax_before_rebate": money(tax_before_rebate),
            "rebate": money(rebate),
            "annual_tax_with_cess": money(annual_tax),
            "monthly_tds": money(monthly_tds),
        },
        "checks": {
            "esi_applicable": esi_applies,
            "annual_ctc_reconciliation": money(total_ctc - (annual_earnings + inputs.annual_performance_bonus + employer_benefits + inputs.round_off_annual)),
        },
    }


class EmployeeCtcService:
    def __init__(self, db: Session, user: User) -> None:
        self.db = db
        self.user = user

    def _employee(self, employee_id: uuid.UUID) -> Employee:
        employee = self.db.scalar(select(Employee).where(
            Employee.id == employee_id,
            Employee.organization_id == self.user.organization_id,
        ))
        if employee is None:
            raise NotFoundError("Employee not found")
        if employee.user.role == UserRole.CONSULTANT:
            raise NotFoundError("Employee not found")
        return employee

    def get(self, employee_id: uuid.UUID) -> EmployeeCtc | None:
        employee = self._employee(employee_id)
        return self.db.scalar(select(EmployeeCtc).where(
            EmployeeCtc.employee_id == employee.id,
            EmployeeCtc.organization_id == self.user.organization_id,
        ))

    def preview(self, employee_id: uuid.UUID, inputs: EmployeeCtcInputs) -> dict[str, dict[str, Decimal]]:
        self._employee(employee_id)
        return calculate_employee_ctc(inputs)

    @staticmethod
    def preview_draft(inputs: EmployeeCtcInputs) -> dict[str, dict[str, Decimal]]:
        return calculate_employee_ctc(inputs)

    def save(self, employee_id: uuid.UUID, inputs: EmployeeCtcInputs) -> EmployeeCtc:
        if self.user.role not in (UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.ACCOUNTANT):
            raise NotFoundError("Employee not found")
        employee = self._employee(employee_id)
        row = self.db.scalar(select(EmployeeCtc).where(
            EmployeeCtc.employee_id == employee.id,
            EmployeeCtc.organization_id == self.user.organization_id,
        ).with_for_update())
        serialized_inputs = inputs.model_dump(mode="json")
        calculation = calculate_employee_ctc(inputs)
        serialized_calculation = json.loads(json.dumps(calculation, default=str))
        if row is None:
            row = EmployeeCtc(
                employee_id=employee.id,
                organization_id=self.user.organization_id,
                inputs=serialized_inputs,
                calculation=serialized_calculation,
            )
            self.db.add(row)
        else:
            row.inputs = serialized_inputs
            row.calculation = serialized_calculation
        profile = dict(employee.profile_data or {})
        profile["ctc"] = str(calculation["summary"]["annual_ctc"])
        employee.profile_data = profile
        self.db.commit()
        self.db.refresh(row)
        return row
