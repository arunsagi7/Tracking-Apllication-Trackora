"""Restore into a disposable database and verify it. Production is protected at every step.

Hard rules enforced in code:
  * A restore NEVER targets the live/production database. The target must differ from the
    DATABASE_URL database, must not be a PostgreSQL system database, must not look like a
    production/dev/staging database, and must look disposable.
  * An existing database is never dropped or overwritten without an explicit human approval flag
    (``approved=True``), and even then only for a clearly disposable target - never the live DB.
  * By default the disposable target must not already exist; it is created fresh, restored, verified,
    and (optionally) dropped afterwards.

Verification (F1) classifies tables by how they belong to a tenant and probes the live schema via
``information_schema`` before issuing any column-specific query, so a table that legitimately lacks
a column never turns into a false failure:
  * organization-scoped tables carry ``organization_id`` -> checked against ``organizations``;
  * user-scoped security tables carry ``user_id`` (no ``organization_id``) -> checked against ``users``;
  * ``login_attempts`` / ``rate_limit_events`` have no tenant/user link -> counted only.
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field

from app.backup.commands import (
    SYSTEM_DATABASES,
    build_create_database,
    build_drop_database,
    build_pg_restore_into,
    build_psql_query,
)
from app.backup.config import BackupConfig
from app.backup.crypto import EncryptionKey, decrypt_file
from app.backup.metadata import BackupMetadata, utcnow
from app.backup.process import run

logger = logging.getLogger("trackora.backup")

# Tables that carry organization_id directly -> tenant isolation checked against organizations.
ORG_SCOPED_TABLES = [
    "users", "employees", "departments", "attendance", "work_sessions", "break_sessions",
    "activity_state_events", "application_usage_events", "activity_reclassification_events",
    "analytics_settings", "application_categories", "application_icons", "screen_share_requests",
    "screen_share_audit_events", "live_monitoring_authorizations", "monitoring_policy_acceptances",
    "desktop_presence", "organization_attendance_settings", "mfa_reset_audit_events",
]
# Security tables that belong to a user (user_id), NOT directly to an organization.
USER_SCOPED_TABLES = [
    "refresh_tokens", "revoked_access_tokens", "mfa_recovery_codes",
    "email_verification_tokens", "password_reset_tokens",
]
# Tables with no tenant/user ownership column: counted only (never orphan-checked).
NO_TENANT_TABLES = ["login_attempts", "rate_limit_events"]

ATTENDANCE_ACTIVITY_TABLES = [
    "attendance", "work_sessions", "break_sessions",
    "activity_state_events", "application_usage_events",
]
AUTH_SECURITY_TABLES = [
    "users", "refresh_tokens", "revoked_access_tokens", "login_attempts",
    "mfa_recovery_codes", "mfa_reset_audit_events", "password_reset_tokens",
    "email_verification_tokens",
]
CRITICAL_TABLES = ["organizations", *ATTENDANCE_ACTIVITY_TABLES, "users", "employees", "departments"]
ALL_KNOWN_TABLES = list(dict.fromkeys(
    [*CRITICAL_TABLES, *ORG_SCOPED_TABLES, *USER_SCOPED_TABLES, *NO_TENANT_TABLES]
))

# Names that must never be a restore target even if they also contain a "disposable" word.
_PROD_LIKE = re.compile(r"(prod|production|live|staging|stage|_dev$|_dev_|^dev$|^trackora$|^trackora_dev$)",
                        re.IGNORECASE)
_DISPOSABLE_LIKE = re.compile(r"(restore|verify|test|tmp|temp|scratch|disposable|dr_)", re.IGNORECASE)


class ProductionOverwriteError(RuntimeError):
    """A restore was aimed at the live/production database, a system database, or an existing
    database without explicit human approval. Refused."""


@dataclass
class Check:
    name: str
    ok: bool
    detail: str


@dataclass
class RestoreReport:
    backup_id: str
    target_db: str
    outcome: str = "pending"            # "success" | "failed"
    duration_seconds: float | None = None
    alembic_version: str | None = None
    table_counts: dict = field(default_factory=dict)
    checks: list = field(default_factory=list)
    error: str | None = None

    @property
    def passed(self) -> bool:
        return self.outcome == "success" and all(c.ok for c in self.checks)


def assert_safe_target(cfg: BackupConfig, target_db: str, *, approved: bool, allow_existing: bool) -> None:
    """Refuse any target that is the live DB, a system DB, or that looks like production/dev/staging.

    The exact-match against the DATABASE_URL database is the hard guarantee; the name heuristics and
    the system-database denylist are additional, independent layers. A disposable-looking word can
    never rescue a production/dev/staging name - the prod check is unconditional.
    """
    if target_db in SYSTEM_DATABASES:
        raise ProductionOverwriteError(f"refusing to target PostgreSQL system database '{target_db}'")
    if target_db == cfg.conn.dbname:
        raise ProductionOverwriteError(
            f"refusing to restore over the live database '{target_db}' (DATABASE_URL target)"
        )
    if _PROD_LIKE.search(target_db):
        raise ProductionOverwriteError(
            f"target '{target_db}' looks like a production/dev/staging database; refusing"
        )
    if not _DISPOSABLE_LIKE.search(target_db):
        raise ProductionOverwriteError(
            f"target '{target_db}' does not look disposable; name it e.g. 'trackora_restore_test'"
        )
    if allow_existing and not approved:
        raise ProductionOverwriteError(
            "dropping/overwriting an existing database requires explicit human approval (approved=True)"
        )


def _query(cfg: BackupConfig, dbname: str, sql: str):
    res = run(build_psql_query(cfg.conn, dbname, sql), timeout=300)
    if not res.ok:
        tail = (res.stderr or "").strip().splitlines()[-1:] or [""]
        raise RuntimeError(f"query failed: {tail[0][:200]}")
    rows = [line.split("|") for line in res.stdout.strip().splitlines() if line != ""]
    return rows


def _probe_schema(q) -> dict:
    """Return {table_name: set(column_names)} for the public schema, or {} if the probe fails."""
    try:
        rows = q("SELECT table_name, column_name FROM information_schema.columns "
                 "WHERE table_schema = 'public'")
    except Exception:  # noqa: BLE001 - absence of probe must not crash verification
        return {}
    schema: dict[str, set] = {}
    for r in rows:
        if len(r) >= 2 and r[0]:
            schema.setdefault(r[0], set()).add(r[1])
    return schema


def verify_restored_db(cfg: BackupConfig, dbname: str, query=None,
                       expected_head: str | None = None, known_revisions=None) -> RestoreReport:
    """Run the full verification battery against an already-restored database.

    ``query(sql) -> list[list[str]]`` is injectable so the battery can be unit-tested without a live
    server; by default it runs real psql queries against ``dbname``. ``expected_head`` /
    ``known_revisions`` (F10) distinguish an older-but-compatible backup from an invalid schema.
    """
    q = query or (lambda sql: _query(cfg, dbname, sql))
    known_revisions = set(known_revisions or [])
    report = RestoreReport(backup_id="", target_db=dbname)

    schema = _probe_schema(q)

    # 1. Schema / Alembic migration compatibility (F10: compare to expected head).
    try:
        rows = q("SELECT version_num FROM alembic_version")
        versions = [r[0] for r in rows if r and r[0]]
        report.alembic_version = versions[0] if versions else None
        if len(versions) != 1:
            report.checks.append(Check("alembic_version", False,
                                       f"expected exactly one version row, got {len(versions)}"))
        else:
            v = versions[0]
            if expected_head and v == expected_head:
                report.checks.append(Check("alembic_version", True, f"at expected head {v}"))
            elif known_revisions and v in known_revisions:
                report.checks.append(Check("alembic_version", True,
                    f"older but compatible revision {v}; run 'alembic upgrade head' after cut-over"))
            elif not expected_head and not known_revisions:
                report.checks.append(Check("alembic_version", True,
                    f"single revision {v} (migration history not supplied for head comparison)"))
            else:
                report.checks.append(Check("alembic_version", False,
                    f"revision {v} is not in the known migration history (invalid/unknown schema)"))
    except Exception as exc:  # noqa: BLE001
        report.checks.append(Check("alembic_version", False, f"missing/unreadable: {exc}"))

    # 2. Critical tables present + record counts (count every known table that exists).
    for table in ALL_KNOWN_TABLES:
        if schema and table not in schema:
            report.table_counts[table] = -1
            continue
        try:
            rows = q(f'SELECT count(*) FROM "{table}"')
            report.table_counts[table] = int(rows[0][0]) if rows and rows[0] else 0
        except Exception as exc:  # noqa: BLE001
            report.table_counts[table] = -1
            report.checks.append(Check(f"table:{table}", False, f"not countable: {exc}"))
    report.checks.append(Check(
        "critical_tables_present",
        all(report.table_counts.get(t, -1) >= 0 for t in CRITICAL_TABLES),
        "all critical tables exist and are countable"
        if all(report.table_counts.get(t, -1) >= 0 for t in CRITICAL_TABLES)
        else "missing: " + ", ".join(t for t in CRITICAL_TABLES if report.table_counts.get(t, -1) < 0),
    ))

    # 3 & 4. Foreign-key integrity + tenant isolation, probing the column first (F1).
    orphan_detail: list[str] = []
    skipped: list[str] = []
    isolation_ok = True

    def _orphan_check(table: str, fk_col: str, parent: str, parent_col: str) -> None:
        nonlocal isolation_ok
        if report.table_counts.get(table, -1) < 0:
            return  # table absent; already reflected in counts
        if schema and fk_col not in schema.get(table, set()):
            skipped.append(f"{table}:no {fk_col}")
            return
        try:
            rows = q(f'SELECT count(*) FROM "{table}" t '
                     f'LEFT JOIN {parent} p ON t.{fk_col} = p.{parent_col} '
                     f'WHERE t.{fk_col} IS NOT NULL AND p.{parent_col} IS NULL')
            orphans = int(rows[0][0]) if rows and rows[0] else 0
            if orphans:
                isolation_ok = False
                orphan_detail.append(f"{table}->{parent}={orphans}")
        except Exception as exc:  # noqa: BLE001
            isolation_ok = False
            orphan_detail.append(f"{table}:error:{exc}")

    for table in ORG_SCOPED_TABLES:
        _orphan_check(table, "organization_id", "organizations", "id")
    for table in USER_SCOPED_TABLES:
        _orphan_check(table, "user_id", "users", "id")

    detail = "no orphaned tenant/user rows"
    if orphan_detail:
        detail = "orphans: " + ", ".join(orphan_detail)
    if skipped:
        detail += " | skipped: " + ", ".join(skipped)
    report.checks.append(Check("tenant_isolation_fk", isolation_ok, detail))

    # 5. Attendance / activity present and countable.
    report.checks.append(Check(
        "attendance_activity",
        all(report.table_counts.get(t, -1) >= 0 for t in ATTENDANCE_ACTIVITY_TABLES),
        ", ".join(f"{t}={report.table_counts.get(t)}" for t in ATTENDANCE_ACTIVITY_TABLES),
    ))

    # 6. Auth / security present and countable.
    report.checks.append(Check(
        "auth_security",
        all(report.table_counts.get(t, -1) >= 0 for t in AUTH_SECURITY_TABLES),
        ", ".join(f"{t}={report.table_counts.get(t)}" for t in AUTH_SECURITY_TABLES),
    ))

    report.outcome = "success" if all(c.ok for c in report.checks) else "failed"
    return report


def restore_to_disposable(
    cfg: BackupConfig, key: EncryptionKey | None, meta: BackupMetadata, target_db: str,
    *, approved: bool = False, drop_existing: bool = False, drop_after: bool = False,
    expected_head: str | None = None, known_revisions=None,
) -> RestoreReport:
    """Create a disposable DB, restore ``meta`` into it, verify, record duration/outcome.

    Never targets the live/system DB. Dropping an existing DB needs ``approved=True`` AND
    ``drop_existing``.
    """
    assert_safe_target(cfg, target_db, approved=approved, allow_existing=drop_existing)
    started = time.monotonic()
    report = RestoreReport(backup_id=meta.backup_id, target_db=target_db)
    archive_path = cfg.backup_dir / meta.archive_name
    tmp_plain = None
    try:
        restore_source = archive_path
        if meta.encrypted:
            if key is None:
                raise RuntimeError("archive is encrypted but no key was provided")
            import os
            import tempfile
            from pathlib import Path
            fd, name = tempfile.mkstemp(prefix=f".restore.{meta.backup_id}.", dir=cfg.backup_dir)
            os.close(fd)
            tmp_plain = Path(name)
            decrypt_file(archive_path, tmp_plain, key)
            restore_source = tmp_plain

        if drop_existing:
            dres = run(build_drop_database(cfg.conn, target_db, cfg.psql_path), timeout=120)
            if not dres.ok:
                raise RuntimeError(f"drop existing failed: {(dres.stderr or '').strip()[:200]}")
        cres = run(build_create_database(cfg.conn, target_db, cfg.psql_path), timeout=120)
        if not cres.ok:
            raise RuntimeError(f"create database failed: {(cres.stderr or '').strip()[:200]}")

        rres = run(build_pg_restore_into(cfg.conn, target_db, str(restore_source), cfg.pg_restore_path),
                   timeout=6 * 3600)
        if not rres.ok:
            raise RuntimeError(f"pg_restore failed: {(rres.stderr or '').strip().splitlines()[-1:] or ['']}")

        verified = verify_restored_db(cfg, target_db, expected_head=expected_head,
                                      known_revisions=known_revisions)
        verified.backup_id = meta.backup_id
        verified.duration_seconds = round(time.monotonic() - started, 3)
        report = verified
        logger.info("restore of %s into %s: %s (%.1fs)", meta.backup_id, target_db,
                    report.outcome, report.duration_seconds or 0.0)
        return report
    except Exception as exc:  # noqa: BLE001
        report.outcome = "failed"
        report.error = str(exc)[:300]
        report.duration_seconds = round(time.monotonic() - started, 3)
        logger.error("restore of %s into %s failed: %s", meta.backup_id, target_db, report.error)
        return report
    finally:
        if tmp_plain is not None and tmp_plain.exists():
            try:
                tmp_plain.unlink()
            except OSError:
                pass
        if drop_after:
            try:
                run(build_drop_database(cfg.conn, target_db, cfg.psql_path), timeout=120)
                logger.info("dropped disposable db %s", target_db)
            except Exception as exc:  # noqa: BLE001
                logger.error("could not drop disposable db %s: %s", target_db, exc)
