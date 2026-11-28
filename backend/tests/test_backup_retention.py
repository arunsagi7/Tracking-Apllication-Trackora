"""Retention policy: GFS selection plus the two hard safety guarantees.

Hermetic: pure logic over metadata, no I/O.
"""

import random
from datetime import datetime, timedelta, timezone

from app.backup.config import RetentionPolicy
from app.backup.metadata import BackupMetadata
from app.backup.retention import classify_tier, select_for_deletion

NOW = datetime(2026, 11, 27, 12, 0, tzinfo=timezone.utc)
POL = RetentionPolicy(daily_days=7, weekly_weeks=4, monthly_months=6)


def mk(dt, *, verified=True, outcome="success", bid=None):
    bid = bid or dt.strftime("%Y%m%dT%H%M%SZ")
    return BackupMetadata(
        backup_id=bid, created_at=dt.isoformat(), tier="daily", archive_name=bid + ".enc",
        dump_format="custom", encrypted=True, encryption="AES-256-GCM", sha256="x",
        plaintext_sha256="y", size_bytes=1, plaintext_size_bytes=1,
        database="u@h:5432/trackora_dev", pg_dump_version="16", environment="production",
        outcome=outcome, verified=verified,
    )


def test_newest_always_kept_and_old_superseded_deleted():
    backups = [mk(NOW - timedelta(days=i)) for i in range(40)]
    dec = select_for_deletion(backups, POL, NOW)
    kept = {b.backup_id for b in dec.keep}
    assert backups[0].backup_id in kept
    assert dec.delete, "old backups beyond all windows should be prunable"


def test_lone_backup_never_deleted():
    assert select_for_deletion([mk(NOW)], POL, NOW).delete == []
    assert select_for_deletion([mk(NOW, verified=False)], POL, NOW).delete == []


def test_nothing_deleted_until_a_newer_backup_is_verified():
    # All unverified -> no deletions at all.
    backups = [mk(NOW - timedelta(days=i), verified=False) for i in range(40)]
    assert select_for_deletion(backups, POL, NOW).delete == []


def test_only_valid_backup_is_retained():
    # Only the newest is verified; superseded older ones may go, but the one valid backup stays.
    backups = [mk(NOW - timedelta(days=i), verified=(i == 0)) for i in range(40)]
    dec = select_for_deletion(backups, POL, NOW)
    newest_verified = max((b for b in backups if b.verified), key=lambda b: b.created_dt)
    assert newest_verified.backup_id in {b.backup_id for b in dec.keep}
    assert all(b.created_dt < newest_verified.created_dt for b in dec.delete)


def test_failed_backups_never_pruned():
    backups = [mk(NOW, verified=True), mk(NOW - timedelta(days=20), outcome="failed",
                                          verified=False, bid="failedone")]
    dec = select_for_deletion(backups, POL, NOW)
    assert all(b.backup_id != "failedone" for b in dec.delete)


def test_randomized_invariants():
    for _ in range(300):
        n = random.randint(1, 60)
        backups = [mk(NOW - timedelta(days=i, hours=random.randint(0, 12)),
                      verified=random.random() < 0.5,
                      outcome="success" if random.random() < 0.9 else "failed")
                   for i in range(n)]
        dec = select_for_deletion(backups, POL, NOW)
        verified_before = {b.backup_id for b in backups if b.verified and b.outcome == "success"}
        deleted = {b.backup_id for b in dec.delete}
        # Invariant 1: never empty the set of verified backups.
        if verified_before:
            assert verified_before - deleted
        # Invariant 2: every deletion has a strictly-newer verified successor.
        for b in dec.delete:
            assert any(o.created_dt > b.created_dt and o.verified and o.outcome == "success"
                       for o in backups)


def test_classify_tier():
    assert classify_tier(NOW, []) == "monthly"
    first = [mk(NOW)]
    assert classify_tier(NOW + timedelta(hours=1), first) == "daily"
