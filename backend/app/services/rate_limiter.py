"""DB-backed, concurrency-safe sliding-window rate limiting.

Counts requests per (bucket, subject) in a rolling window. Concurrency safety: a transaction-scoped
PostgreSQL advisory lock keyed on (bucket, subject) serializes simultaneous checks for the SAME subject so
two in-flight requests can never both pass the limit; different subjects never contend. Multi-replica safe,
because Postgres is the single shared counter (no in-process state).

Cleanup is sampled and bounded (never a full scan on every request), so the table cannot grow without bound
and no single request pays an expensive delete.
"""

import logging
import random
from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core import clock
from app.core.config import get_settings
from app.core.exceptions import TooManyRequestsError
from app.models.security import RateLimitEvent

log = logging.getLogger("trackora.ratelimit")


@dataclass(frozen=True)
class RateRule:
    bucket: str
    limit: int
    window: timedelta


class RateLimiter:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.settings = get_settings()

    def enforce(self, rule: RateRule, subject: str, *, fail_open: bool) -> None:
        """Record one request and raise ``TooManyRequestsError`` (429 + Retry-After) if ``subject`` is over
        ``rule.limit`` within ``rule.window``.

        ``fail_open`` controls what happens if the limiter's OWN database operation fails: when True (employee
        activity ingestion) the request is allowed through and the failure is logged; when False the error
        propagates. A 429 is never swallowed, regardless of ``fail_open``.
        """
        if not self.settings.RATE_LIMIT_ENABLED:
            return
        try:
            self._check_and_record(rule, subject)
            self._maybe_prune()
        except TooManyRequestsError:
            raise
        except SQLAlchemyError:
            log.exception(
                "Rate limiter database error", extra={"bucket": rule.bucket, "fail_open": fail_open}
            )
            if not fail_open:
                raise

    def _check_and_record(self, rule: RateRule, subject: str) -> None:
        # A SAVEPOINT isolates the limiter's writes: on any failure it rolls back without poisoning the
        # request's outer transaction (so fail-open can let the real work proceed).
        with self.db.begin_nested():
            # Transaction-scoped advisory lock: serializes concurrent checks for this exact (bucket, subject)
            # across connections/replicas. Released automatically at the end of the request transaction.
            self.db.execute(select(func.pg_advisory_xact_lock(func.hashtext(rule.bucket), func.hashtext(subject))))
            now = clock.utcnow()
            since = now - rule.window
            count, oldest = self.db.execute(
                select(func.count(), func.min(RateLimitEvent.created_at)).where(
                    RateLimitEvent.bucket == rule.bucket,
                    RateLimitEvent.subject == subject,
                    RateLimitEvent.created_at >= since,
                )
            ).one()
            if count >= rule.limit and oldest is not None:
                retry = int((oldest + rule.window - now).total_seconds()) + 1
                raise TooManyRequestsError(
                    "Too many requests. Please slow down and try again shortly.", max(1, retry)
                )
            self.db.add(RateLimitEvent(bucket=rule.bucket, subject=subject))
            self.db.flush()

    def _maybe_prune(self) -> None:
        if random.random() >= self.settings.RATE_LIMIT_CLEANUP_PROBABILITY:
            return
        self.prune()

    def prune(self) -> int:
        """Delete a bounded batch of rows older than the retention window. Returns rows removed."""
        cutoff = clock.utcnow() - timedelta(minutes=self.settings.RATE_LIMIT_RETENTION_MINUTES)
        batch = self.settings.RATE_LIMIT_CLEANUP_BATCH
        with self.db.begin_nested():
            ids = self.db.execute(
                select(RateLimitEvent.id).where(RateLimitEvent.created_at < cutoff).limit(batch)
            ).scalars().all()
            if not ids:
                return 0
            self.db.execute(delete(RateLimitEvent).where(RateLimitEvent.id.in_(ids)))
        return len(ids)
