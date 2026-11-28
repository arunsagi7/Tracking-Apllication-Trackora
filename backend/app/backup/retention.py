"""Grandfather-father-son retention with hard safety guarantees.

Selection
---------
Among SUCCESSFUL backups, keep:
  * the newest backup overall (always);
  * the newest backup of each of the last ``daily_days`` days;
  * the newest backup of each of the last ``weekly_weeks`` ISO weeks;
  * the newest backup of each of the last ``monthly_months`` calendar months.
Everything else is a deletion candidate.

Safety guarantees (these override the selection above - a candidate is kept if any apply)
-----------------------------------------------------------------------------------------
  1. An older backup is never deleted unless a NEWER backup has been verified successfully.
     (Consequence: the newest verified backup has no newer verified successor, so it is never
     deleted; if only one verified backup exists it is that one, so "never delete the only valid
     backup" is guaranteed.)
  2. The single newest backup overall is never deleted, even if not yet verified.
Failed backups are never pruned here; an operator reviews them explicitly.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from app.backup.metadata import BackupMetadata


@dataclass
class RetentionDecision:
    keep: list[BackupMetadata]
    delete: list[BackupMetadata]
    reasons: dict[str, str]   # backup_id -> why kept / why deletable


def _months_before(now: datetime, months: int) -> tuple[int, int]:
    """Return (year, month) that is ``months`` calendar months before ``now``."""
    base = now.year * 12 + (now.month - 1) - months
    return base // 12, base % 12 + 1


def select_for_deletion(
    backups: list[BackupMetadata], policy, now: datetime | None = None
) -> RetentionDecision:
    now = now or datetime.now(timezone.utc)
    successful = sorted(
        (b for b in backups if b.outcome == "success"),
        key=lambda b: b.created_dt,
        reverse=True,
    )
    reasons: dict[str, str] = {}
    keep_ids: set[str] = set()

    if not successful:
        return RetentionDecision(keep=[], delete=[], reasons={})

    # Always keep the newest overall.
    newest = successful[0]
    keep_ids.add(newest.backup_id)
    reasons[newest.backup_id] = "newest backup overall"

    # Daily buckets: newest per day within the daily window.
    daily_cutoff = (now - timedelta(days=policy.daily_days)).date()
    seen_day: set = set()
    for b in successful:  # newest first, so first seen per key is the one to keep
        d = b.created_dt.date()
        if d > daily_cutoff and d not in seen_day:
            seen_day.add(d)
            keep_ids.add(b.backup_id)
            reasons.setdefault(b.backup_id, f"daily: newest of {d.isoformat()}")

    # Weekly buckets: newest per ISO (year, week) within the weekly window.
    weekly_cutoff = now - timedelta(weeks=policy.weekly_weeks)
    seen_week: set = set()
    for b in successful:
        if b.created_dt > weekly_cutoff:
            iso = b.created_dt.isocalendar()
            key = (iso[0], iso[1])
            if key not in seen_week:
                seen_week.add(key)
                keep_ids.add(b.backup_id)
                reasons.setdefault(b.backup_id, f"weekly: newest of ISO week {key[0]}-W{key[1]:02d}")

    # Monthly buckets: newest per (year, month) within the monthly window.
    my, mm = _months_before(now, policy.monthly_months)
    monthly_floor = my * 12 + (mm - 1)
    seen_month: set = set()
    for b in successful:
        ym = b.created_dt.year * 12 + (b.created_dt.month - 1)
        if ym >= monthly_floor:
            key = (b.created_dt.year, b.created_dt.month)
            if key not in seen_month:
                seen_month.add(key)
                keep_ids.add(b.backup_id)
                reasons.setdefault(b.backup_id, f"monthly: newest of {key[0]}-{key[1]:02d}")

    # Deletion candidates = successful but not selected by any bucket.
    delete: list[BackupMetadata] = []
    for b in successful:
        if b.backup_id in keep_ids:
            continue
        # Safety 1: keep unless a strictly newer backup was verified successfully.
        has_newer_verified = any(
            other.created_dt > b.created_dt and other.verified for other in successful
        )
        if not has_newer_verified:
            keep_ids.add(b.backup_id)
            reasons[b.backup_id] = "retained: no newer verified backup exists yet"
            continue
        reasons[b.backup_id] = "superseded and a newer verified backup exists"
        delete.append(b)

    keep = [b for b in successful if b.backup_id in keep_ids]
    return RetentionDecision(keep=keep, delete=delete, reasons=reasons)


def classify_tier(created: datetime, existing: list[BackupMetadata]) -> str:
    """Assign a tier label to a new backup: the first backup in its month is 'monthly', else the
    first in its ISO week is 'weekly', else 'daily'. Purely a label for reporting/metadata; the
    retention math above re-derives buckets from timestamps and does not depend on it."""
    same_month = [b for b in existing if b.outcome == "success"
                  and b.created_dt.year == created.year and b.created_dt.month == created.month]
    if not same_month:
        return "monthly"
    iso = created.isocalendar()
    same_week = [b for b in existing if b.outcome == "success"
                 and b.created_dt.isocalendar()[0] == iso[0]
                 and b.created_dt.isocalendar()[1] == iso[1]]
    if not same_week:
        return "weekly"
    return "daily"
