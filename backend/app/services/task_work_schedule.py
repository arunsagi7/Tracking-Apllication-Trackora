"""The company work schedule behind task capacity, the work timeline and KPI targets (HRMS ``work_schedule.py``)."""

import calendar
import uuid
from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy.orm import Session

from app.core.exceptions import BusinessRuleError, ForbiddenError
from app.models.enums import UserRole
from app.models.task_work_schedule import TaskWorkSchedule
from app.models.user import User
from app.schemas.task import WorkScheduleBreak, WorkScheduleResponse, WorkScheduleUpdate

_DEFAULT = WorkScheduleUpdate(
    daily_target_hours=10,
    shift_start="09:00",
    shift_end="20:00",
    working_days=[0, 1, 2, 3, 4, 5],
    breaks=[
        {"name": "Morning Tea Break", "start": "11:00", "end": "11:10"},
        {"name": "Lunch Break", "start": "13:30", "end": "14:10"},
        {"name": "Evening Tea Break", "start": "17:30", "end": "17:45"},
    ],
)


def _as_time(value: str, label: str) -> time:
    try:
        return datetime.strptime(value, "%H:%M").time()
    except ValueError:
        raise BusinessRuleError(f"{label} must use 24-hour HH:MM format.") from None


def _minutes(value: time) -> int:
    return value.hour * 60 + value.minute


def _text(value: time) -> str:
    return value.strftime("%H:%M")


def _clean(data: WorkScheduleUpdate) -> dict:
    """Validated column values; every message matches HRMS."""
    if not 0 < data.daily_target_hours <= 24:
        raise BusinessRuleError("Daily target hours must be greater than 0 and no more than 24.")
    start, end = _as_time(data.shift_start, "Shift start"), _as_time(data.shift_end, "Shift end")
    if end <= start:
        raise BusinessRuleError("Shift end must be later than shift start on the same day.")
    if data.daily_target_hours > (_minutes(end) - _minutes(start)) / 60:
        raise BusinessRuleError("Daily target cannot be longer than the shift.")
    if not data.working_days:
        raise BusinessRuleError("Select at least one working day.")
    if any(day < 0 or day > 6 for day in data.working_days):
        raise BusinessRuleError("Working days must be weekdays numbered 0 to 6.")

    breaks = []
    for index, item in enumerate(data.breaks, 1):
        name = item.name.strip()
        if not name:
            raise BusinessRuleError(f"Break {index} needs a name.")
        b_start, b_end = _as_time(item.start, f"Break {index} start"), _as_time(item.end, f"Break {index} end")
        if b_end <= b_start:
            raise BusinessRuleError(f"Break {index} end must be later than its start.")
        if b_start < start or b_end > end:
            raise BusinessRuleError(f"Break {index} must be within the shift.")
        breaks.append({"name": name, "start": _text(b_start), "end": _text(b_end)})
    breaks.sort(key=lambda item: item["start"])
    for previous, current in zip(breaks, breaks[1:], strict=False):
        if current["start"] < previous["end"]:
            raise BusinessRuleError(f"{previous['name']} overlaps {current['name']}.")
    return {
        "daily_target_hours": Decimal(str(data.daily_target_hours)).quantize(Decimal("0.01")),
        "shift_start": start, "shift_end": end,
        "working_days": sorted(set(data.working_days)), "breaks": breaks,
    }


def get_work_schedule(db: Session, organization_id: uuid.UUID) -> WorkScheduleResponse:
    row = db.get(TaskWorkSchedule, organization_id)
    values = _clean(_DEFAULT) if row is None else {
        "daily_target_hours": row.daily_target_hours, "shift_start": row.shift_start, "shift_end": row.shift_end,
        "working_days": row.working_days, "breaks": row.breaks,
    }
    breaks = [
        WorkScheduleBreak(**item, duration_minutes=(
            _minutes(_as_time(item["end"], "Break end")) - _minutes(_as_time(item["start"], "Break start"))))
        for item in values["breaks"]
    ]
    shift_minutes = _minutes(values["shift_end"]) - _minutes(values["shift_start"])
    allowance = sum(item.duration_minutes for item in breaks)
    return WorkScheduleResponse(
        daily_target_hours=float(values["daily_target_hours"]),
        shift_start=_text(values["shift_start"]), shift_end=_text(values["shift_end"]),
        shift_hours=round(shift_minutes / 60, 2), working_days=values["working_days"], breaks=breaks,
        break_allowance_minutes=allowance, break_allowance_hours=round(allowance / 60, 2),
        net_scheduled_minutes=shift_minutes - allowance,
    )


def save_work_schedule(db: Session, user: User, data: WorkScheduleUpdate) -> WorkScheduleResponse:
    if user.role not in (UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.MANAGER):
        raise ForbiddenError("Only admins can manage work schedule settings.")
    values = _clean(data)
    row = db.get(TaskWorkSchedule, user.organization_id)
    if row is None:
        row = TaskWorkSchedule(organization_id=user.organization_id)
        db.add(row)
    for name, value in values.items():
        setattr(row, name, value)
    row.updated_by_user_id = user.id
    db.commit()
    return get_work_schedule(db, user.organization_id)


def scheduled_workdays(year: int, month: int, working_days: list[int]) -> int:
    return sum(
        date(year, month, day).weekday() in working_days
        for day in range(1, calendar.monthrange(year, month)[1] + 1)
    )
