"""Restore safety guard (F11) and the verification battery (F1 + F10) with an injected query."""

from pathlib import Path

import pytest

from app.backup.config import BackupConfig
from app.backup.dburl import parse_database_url
from app.backup.restore import (
    ORG_SCOPED_TABLES,
    USER_SCOPED_TABLES,
    ProductionOverwriteError,
    assert_safe_target,
    verify_restored_db,
)

CONN = parse_database_url("postgresql+psycopg://trackora:p%40ss@localhost:5432/trackora_dev")
HEAD = "c3f9a1d7e2b4"
KNOWN = {HEAD, "d4a7f1b9e3c8", "b8d3e5a1c6f2", "98c04da228eb"}


def _cfg():
    return BackupConfig(backup_dir=Path("/tmp/b"), conn=CONN, environment="production")


# ---- F11: target protection ----------------------------------------------------------------
@pytest.mark.parametrize("target", [
    "trackora_dev", "trackora", "app_production", "live_main", "customers_dev",
    "staging_db", "prod_restore", "restore_production", "myapp_dev_copy",  # prod/dev wins over disposable word
])
def test_prod_dev_staging_targets_refused(target):
    with pytest.raises(ProductionOverwriteError):
        assert_safe_target(_cfg(), target, approved=False, allow_existing=False)


@pytest.mark.parametrize("sysdb", ["postgres", "template0", "template1"])
def test_system_databases_refused_as_target(sysdb):
    with pytest.raises(ProductionOverwriteError):
        assert_safe_target(_cfg(), sysdb, approved=False, allow_existing=False)


@pytest.mark.parametrize("target", ["trackora_restore_test", "dr_verify_20261127", "scratch_restore_db"])
def test_disposable_targets_allowed(target):
    assert_safe_target(_cfg(), target, approved=False, allow_existing=False)


def test_dropping_existing_requires_human_approval():
    with pytest.raises(ProductionOverwriteError):
        assert_safe_target(_cfg(), "trackora_restore_test", approved=False, allow_existing=True)
    assert_safe_target(_cfg(), "trackora_restore_test", approved=True, allow_existing=True)


# ---- F1: verification battery with a probed schema -----------------------------------------
PUBLIC_COLUMNS = []
for _t in ORG_SCOPED_TABLES:
    PUBLIC_COLUMNS.append([_t, "organization_id"])
for _t in USER_SCOPED_TABLES:
    PUBLIC_COLUMNS.append([_t, "user_id"])
for _t in ["organizations", "login_attempts", "rate_limit_events"]:
    PUBLIC_COLUMNS.append([_t, "id"])


def _healthy_query(sql):
    s = sql.lower()
    if "information_schema.columns" in s:
        return [list(r) for r in PUBLIC_COLUMNS]
    if "alembic_version" in s:
        return [[HEAD]]
    if "left join" in s:
        return [["0"]]            # no orphans
    if "count(*)" in s:
        return [["5"]]
    return [["0"]]


def test_healthy_db_passes_with_head():
    report = verify_restored_db(_cfg(), "trackora_restore_test", query=_healthy_query,
                                expected_head=HEAD, known_revisions=KNOWN)
    assert report.passed, [c.detail for c in report.checks if not c.ok]
    alembic = next(c for c in report.checks if c.name == "alembic_version")
    assert "at expected head" in alembic.detail
    iso = next(c for c in report.checks if c.name == "tenant_isolation_fk")
    assert iso.ok and "no orphaned" in iso.detail


def test_org_scoped_orphans_fail():
    def breached(sql):
        s = sql.lower()
        if 'from "employees" t' in s and "left join organizations" in s:
            return [["4"]]
        return _healthy_query(sql)
    report = verify_restored_db(_cfg(), "trackora_restore_test", query=breached,
                                expected_head=HEAD, known_revisions=KNOWN)
    iso = next(c for c in report.checks if c.name == "tenant_isolation_fk")
    assert not iso.ok and "employees->organizations=4" in iso.detail
    assert report.outcome == "failed"


def test_user_scoped_orphans_fail():
    def breached(sql):
        s = sql.lower()
        if 'from "refresh_tokens" t' in s and "left join users" in s:
            return [["2"]]
        return _healthy_query(sql)
    report = verify_restored_db(_cfg(), "trackora_restore_test", query=breached,
                                expected_head=HEAD, known_revisions=KNOWN)
    iso = next(c for c in report.checks if c.name == "tenant_isolation_fk")
    assert not iso.ok and "refresh_tokens->users=2" in iso.detail


def test_user_scoped_tables_are_not_queried_against_organizations():
    """Regression for the original F1 bug: the six user-scoped tables must never be joined to
    organizations (they have no organization_id)."""
    seen = []

    def recording(sql):
        seen.append(sql)
        return _healthy_query(sql)
    verify_restored_db(_cfg(), "trackora_restore_test", query=recording,
                       expected_head=HEAD, known_revisions=KNOWN)
    for t in USER_SCOPED_TABLES:
        assert not any(f'from "{t}" t' in q.lower() and "organizations" in q.lower() for q in seen), \
            f"{t} was wrongly joined to organizations"


def test_missing_tenant_column_is_skipped_not_failed():
    """If the probed schema shows a table lacks its tenant column (older backup), it is skipped,
    not treated as an orphan failure."""
    # table present but missing organization_id (older schema): must be SKIPPED, not failed
    cols = [r for r in PUBLIC_COLUMNS if r[0] != "mfa_reset_audit_events"]
    cols.append(["mfa_reset_audit_events", "id"])

    def q(sql):
        s = sql.lower()
        if "information_schema.columns" in s:
            return [list(r) for r in cols]
        return _healthy_query(sql)
    report = verify_restored_db(_cfg(), "trackora_restore_test", query=q,
                                expected_head=HEAD, known_revisions=KNOWN)
    iso = next(c for c in report.checks if c.name == "tenant_isolation_fk")
    assert iso.ok and "mfa_reset_audit_events:no organization_id" in iso.detail


# ---- F10: alembic head comparison ----------------------------------------------------------
def test_older_but_known_revision_passes_with_note():
    def q(sql):
        if "alembic_version" in sql.lower():
            return [["b8d3e5a1c6f2"]]   # an older, known revision
        return _healthy_query(sql)
    report = verify_restored_db(_cfg(), "trackora_restore_test", query=q,
                                expected_head=HEAD, known_revisions=KNOWN)
    alembic = next(c for c in report.checks if c.name == "alembic_version")
    assert alembic.ok and "older but compatible" in alembic.detail
    assert report.passed


def test_unknown_revision_fails():
    def q(sql):
        if "alembic_version" in sql.lower():
            return [["deadbeefcafe"]]   # not in known history
        return _healthy_query(sql)
    report = verify_restored_db(_cfg(), "trackora_restore_test", query=q,
                                expected_head=HEAD, known_revisions=KNOWN)
    alembic = next(c for c in report.checks if c.name == "alembic_version")
    assert not alembic.ok and "invalid/unknown" in alembic.detail
    assert report.outcome == "failed"


def test_missing_alembic_table_fails():
    def q(sql):
        if "alembic_version" in sql.lower():
            raise RuntimeError('relation "alembic_version" does not exist')
        return _healthy_query(sql)
    report = verify_restored_db(_cfg(), "trackora_restore_test", query=q,
                                expected_head=HEAD, known_revisions=KNOWN)
    assert report.outcome == "failed"
