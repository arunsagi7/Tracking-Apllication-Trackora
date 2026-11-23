"""The ONLY source of "now" for attendance. Always server-side, timezone-aware, UTC.

Tests replace ``utcnow`` to simulate other moments (overnight sessions, late arrivals, ...).
"""

from datetime import UTC, datetime


def utcnow() -> datetime:
    return datetime.now(UTC)
