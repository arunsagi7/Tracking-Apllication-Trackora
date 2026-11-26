"""Phase A2: DB-backed rate limiting.

Covers limits, 429 + Retry-After, employee isolation, offline/batch counting, the screen-share employee
ceiling (heartbeat path), limiter DB-failure fail-open, advisory-lock concurrency safety and pruning.

Rate limiting is disabled for the general suite (see conftest); every test here enables it explicitly.
"""

import threading
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.exc import SQLAlchemyError

from app.core import clock
from app.core.config import get_settings
from app.models.security import RateLimitEvent
from app.services.rate_limiter import RateLimiter, RateRule
from tests.conftest import REGISTER_URL, STRONG_PASSWORD
from tests.test_activity import ACT, app_event, ready, set_now, state_event, upload, worker  # noqa: F401


@pytest.fixture
def rl(monkeypatch):
    """Enable rate limiting on the shared settings singleton for the duration of a test."""
    s = get_settings()
    monkeypatch.setattr(s, "RATE_LIMIT_ENABLED", True)
    return s


def _rule(limit=3, minutes=5, bucket="unit"):
    return RateRule(bucket, limit, timedelta(minutes=minutes))


# ---- limiter unit behaviour ---------------------------------------------------------------

def test_limiter_boundary_and_employee_isolation(db_session, rl):
    limiter = RateLimiter(db_session)
    rule = _rule(limit=3)
    for _ in range(3):
        limiter.enforce(rule, "employee-A", fail_open=False)      # 3 allowed
    with pytest.raises(Exception) as exc:
        limiter.enforce(rule, "employee-A", fail_open=False)      # 4th blocked
    assert getattr(exc.value, "status_code", None) == 429
    # A different subject is unaffected: limits are per (bucket, subject).
    limiter.enforce(rule, "employee-B", fail_open=False)


def test_counts_are_per_request_not_per_event(db_session, rl):
    """One call == one unit, so a 500-event offline catch-up batch consumes a single slot."""
    limiter = RateLimiter(db_session)
    rule = _rule(limit=1, bucket="activity")
    limiter.enforce(rule, "emp", fail_open=True)                  # one upload (any size) = 1
    with pytest.raises(Exception) as exc:
        limiter.enforce(rule, "emp", fail_open=True)
    assert getattr(exc.value, "status_code", None) == 429


def test_screenshare_employee_ceiling(db_session, rl):
    """The heartbeat/employee bucket allows a high ceiling and only blocks a runaway client."""
    limiter = RateLimiter(db_session)
    rule = _rule(limit=5, bucket="ss_employee")
    for _ in range(5):
        limiter.enforce(rule, "emp", fail_open=False)
    with pytest.raises(Exception) as exc:
        limiter.enforce(rule, "emp", fail_open=False)
    assert getattr(exc.value, "status_code", None) == 429


def test_limiter_acquires_advisory_lock_before_counting(db_session, rl, monkeypatch):
    """Concurrency safety: the (bucket, subject) advisory lock is taken before the count, so simultaneous
    requests for the same subject serialize and cannot both pass."""
    seen = []
    real = db_session.execute

    def spy(statement, *a, **k):
        try:
            seen.append(str(statement))
        except Exception:
            seen.append("<unprintable>")
        return real(statement, *a, **k)

    monkeypatch.setattr(db_session, "execute", spy)
    RateLimiter(db_session).enforce(_rule(limit=10), "emp", fail_open=False)
    lock_idx = next((i for i, s in enumerate(seen) if "pg_advisory_xact_lock" in s), None)
    count_idx = next((i for i, s in enumerate(seen) if "count(" in s.lower()), None)
    assert lock_idx is not None, seen
    assert count_idx is not None and lock_idx < count_idx, seen


def test_disabled_is_a_noop(db_session, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_ENABLED", False)
    limiter = RateLimiter(db_session)
    rule = _rule(limit=1)
    for _ in range(10):
        limiter.enforce(rule, "emp", fail_open=False)             # never raises when disabled


def test_prune_removes_only_expired_rows(db_session, rl):
    limiter = RateLimiter(db_session)
    now = clock.utcnow()
    old = RateLimitEvent(bucket="p", subject="s")
    old.created_at = now - timedelta(minutes=get_settings().RATE_LIMIT_RETENTION_MINUTES + 10)
    fresh = RateLimitEvent(bucket="p", subject="s")
    fresh.created_at = now
    db_session.add_all([old, fresh])
    db_session.flush()
    removed = limiter.prune()
    assert removed >= 1
    remaining = db_session.execute(
        select(func.count()).select_from(RateLimitEvent).where(RateLimitEvent.bucket == "p")
    ).scalar_one()
    assert remaining == 1                                         # only the fresh row survives


# ---- endpoint behaviour -------------------------------------------------------------------

def test_register_is_rate_limited_per_ip_with_retry_after(client, rl, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_REGISTER_MAX", 3)
    ok = 0
    last = None
    for i in range(4):
        last = client.post(REGISTER_URL, json={
            "organization_name": f"RL Org {i}", "organization_slug": f"rl-org-{uuid.uuid4().hex[:8]}",
            "email": f"admin-{uuid.uuid4().hex[:8]}@example.com", "password": STRONG_PASSWORD})
        if last.status_code == 201:
            ok += 1
    assert ok == 3
    assert last.status_code == 429
    assert int(last.headers["retry-after"]) >= 1


def test_activity_ingestion_is_rate_limited(client, ready, rl, monkeypatch):
    monkeypatch.setattr(get_settings(), "RATE_LIMIT_ACTIVITY_MAX", 1)
    who, session_id = ready
    first = upload(client, who, session_id, states=[state_event("ACTIVE", "09:30", "09:45")])
    assert first.status_code == 200, first.text              # a multi-/single-event batch = one request
    second = upload(client, who, session_id, states=[state_event("ACTIVE", "09:46", "09:50")])
    assert second.status_code == 429
    assert int(second.headers["retry-after"]) >= 1


def test_activity_fails_open_when_limiter_db_errors(client, ready, rl, monkeypatch, caplog):
    """A limiter DB failure must never lose employee activity: the upload still succeeds."""
    def boom(self, rule, subject):
        raise SQLAlchemyError("simulated limiter failure")

    monkeypatch.setattr(RateLimiter, "_check_and_record", boom)
    who, session_id = ready
    with caplog.at_level("ERROR"):
        r = upload(client, who, session_id, states=[state_event("ACTIVE", "09:30", "09:45")])
    assert r.status_code == 200, r.text
    assert any("Rate limiter database error" in m for m in caplog.messages)


# ---- concurrency (needs a real PostgreSQL connection; self-cleaning) ----------------------

def test_concurrent_requests_cannot_exceed_limit(rl):
    """Two+ simultaneous requests for the same subject must not both pass: the advisory lock serializes
    them, so with limit N exactly N of M>N concurrent attempts succeed. Uses independent connections and
    cleans up its own rows."""
    from app.database.session import engine

    if engine.dialect.name != "postgresql":
        pytest.skip("advisory-lock concurrency test requires PostgreSQL")

    subject = f"conc-{uuid.uuid4().hex}"
    rule = RateRule("conc", 3, timedelta(minutes=5))
    attempts = 8
    start = threading.Barrier(attempts)
    results: list[bool] = []
    lock = threading.Lock()

    def worker_thread():
        start.wait()
        conn = engine.connect()
        trans = conn.begin()
        from sqlalchemy.orm import Session
        sess = Session(bind=conn)
        allowed = True
        try:
            RateLimiter(sess).enforce(rule, subject, fail_open=False)
            trans.commit()
        except Exception:
            allowed = False
            trans.rollback()
        finally:
            sess.close()
            conn.close()
        with lock:
            results.append(allowed)

    threads = [threading.Thread(target=worker_thread) for _ in range(attempts)]
    try:
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert sum(results) == 3, results                 # exactly the limit succeeded, never more
    finally:
        cleanup = engine.connect()
        cleanup.execute(delete(RateLimitEvent).where(RateLimitEvent.subject == subject))
        cleanup.commit()
        cleanup.close()
