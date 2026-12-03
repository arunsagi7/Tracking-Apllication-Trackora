"""Pure attendance rules: time zones, lateness, half-day, absence cut-off, durations.

Nothing here touches the database or the clock, so every rule is easy to test.

Conventions
-----------
* All instants are timezone-aware (stored in UTC). The *attendance date* of a clock-in is the
  calendar date in the ORGANIZATION'S time zone, never the browser's or the server's.
* Weekdays follow Python: Monday = 0 ... Sunday = 6.
* "Late": the first clock-in of the day is after expected start + grace period (local time) on a
  working day.
* "Half day": a day with no open session whose NET work is below the half-day minimum.
* "Absent" is never stored by clock-in. It is derived for a working day once the organization's
  attendance cut-off (= expected end time, local) has passed and the employee has no record.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.models.attendance import OrganizationAttendanceSettings
from app.models.enums import AttendanceStatus

DEFAULT_WORKING_DAYS = (0, 1, 2, 3, 4)


@dataclass(frozen=True)
class AttendanceRules:
    timezone_name: str
    tz: ZoneInfo
    working_days: frozenset[int]
    start: time
    end: time
    grace_minutes: int
    half_day_seconds: int
    auto_clock_in: bool = False


def load_zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        raise ValueError(f"Unknown time zone '{name}'") from None


def default_rules() -> AttendanceRules:
    return AttendanceRules(
        timezone_name="UTC", tz=ZoneInfo("UTC"), working_days=frozenset(DEFAULT_WORKING_DAYS),
        start=time(9, 0), end=time(18, 0), grace_minutes=15, half_day_seconds=4 * 3600,
        auto_clock_in=False,
    )


def rules_from_settings(row: OrganizationAttendanceSettings | None) -> AttendanceRules:
    """Settings row -> rules. No row means the documented defaults."""
    if row is None:
        return default_rules()
    try:
        tz = load_zone(row.timezone)
        name = row.timezone
    except ValueError:  # an unknown zone must never take attendance down; fall back to UTC
        tz, name = ZoneInfo("UTC"), "UTC"
    return AttendanceRules(
        timezone_name=name, tz=tz, working_days=frozenset(row.working_days or DEFAULT_WORKING_DAYS),
        start=row.expected_start_time, end=row.expected_end_time, grace_minutes=row.grace_period_minutes,
        half_day_seconds=int(Decimal(row.half_day_min_hours) * 3600),
        auto_clock_in=bool(row.auto_clock_in_enabled),
    )


def local_date(instant: datetime, rules: AttendanceRules) -> date:
    return instant.astimezone(rules.tz).date()


def is_working_day(day: date, rules: AttendanceRules) -> bool:
    return day.weekday() in rules.working_days


def duration_seconds(start: datetime, end: datetime) -> int:
    """Whole seconds from start to end. Never negative, works across midnight and DST changes."""
    return max(0, int((end - start).total_seconds()))


def is_late(first_clock_in: datetime | None, rules: AttendanceRules) -> bool:
    if first_clock_in is None:
        return False
    local = first_clock_in.astimezone(rules.tz)
    if not is_working_day(local.date(), rules):
        return False
    limit = datetime.combine(local.date(), rules.start) + timedelta(minutes=rules.grace_minutes)
    return local.replace(tzinfo=None) > limit


def classify(
    first_clock_in: datetime | None, net_work_seconds: int, has_open_session: bool, rules: AttendanceRules
) -> AttendanceStatus:
    """Status of a day that has at least one clock-in."""
    if not has_open_session and net_work_seconds < rules.half_day_seconds:
        return AttendanceStatus.HALF_DAY
    return AttendanceStatus.LATE if is_late(first_clock_in, rules) else AttendanceStatus.PRESENT


def absence_is_countable(day: date, now: datetime, rules: AttendanceRules) -> bool:
    """May a missing record on ``day`` be treated as ABSENT yet?"""
    if not is_working_day(day, rules):
        return False
    today = local_date(now, rules)
    if day < today:
        return True
    if day > today:
        return False
    return now.astimezone(rules.tz).time() >= rules.end


def utc(instant: datetime) -> datetime:
    return instant.astimezone(UTC)
