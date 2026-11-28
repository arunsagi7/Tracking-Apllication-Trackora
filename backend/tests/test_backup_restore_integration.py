"""Live disposable-database restore test. Skipped unless BACKUP_TEST_DATABASE_URL is set.

SAFETY: this test only runs against a DISPOSABLE database whose URL you provide explicitly via
BACKUP_TEST_DATABASE_URL. It refuses to run against trackora_dev / production (the safe-target
guard also enforces this). It never touches the application's own DATABASE_URL. It requires real
pg_dump / pg_restore / psql on PATH and a reachable PostgreSQL server.

Run it (example, PowerShell):
    $env:BACKUP_TEST_DATABASE_URL = "postgresql+psycopg://postgres:pw@localhost:5432/postgres"
    $env:TRACKORA_BACKUP_ENCRYPTION_KEY = (python -m app.backup gen-key)
    pytest tests/test_backup_restore_integration.py -v
"""

import os
import shutil
import uuid
from pathlib import Path

import pytest

pytestmark = pytest.mark.integration

TEST_URL = os.environ.get("BACKUP_TEST_DATABASE_URL")


@pytest.mark.skipif(not TEST_URL, reason="set BACKUP_TEST_DATABASE_URL to a disposable server to run")
@pytest.mark.skipif(shutil.which("pg_dump") is None or shutil.which("pg_restore") is None
                    or shutil.which("psql") is None, reason="pg_dump/pg_restore/psql not on PATH")
def test_backup_and_disposable_restore_roundtrip(tmp_path):
    from app.backup.commands import build_create_database, build_drop_database, build_psql_query
    from app.backup.config import BackupConfig, RetentionPolicy
    from app.backup.crypto import EncryptionKey
    from app.backup.dburl import parse_database_url
    from app.backup.process import run
    from app.backup.restore import restore_to_disposable
    from app.backup.runner import create_backup, verify_backup

    admin_conn = parse_database_url(TEST_URL)
    # Build a throwaway SOURCE database we fully own for this test, then back IT up.
    source_db = f"trackora_bkptest_src_{uuid.uuid4().hex[:8]}"
    target_db = f"trackora_restore_test_{uuid.uuid4().hex[:8]}"
    key = EncryptionKey.from_base64(EncryptionKey.generate_base64())

    run(build_create_database(admin_conn, source_db))
    try:
        # minimal schema with a tenant table + org FK, to exercise the verification battery
        src = admin_conn.with_dbname(source_db)
        ddl = (
            "CREATE TABLE organizations (id uuid PRIMARY KEY);"
            "CREATE TABLE users (id uuid PRIMARY KEY, organization_id uuid REFERENCES organizations(id));"
            "CREATE TABLE alembic_version (version_num varchar(32) PRIMARY KEY);"
            "INSERT INTO alembic_version VALUES ('c3f9a1d7e2b4');"
            "INSERT INTO organizations VALUES (gen_random_uuid());"
        )
        run(build_psql_query(admin_conn, source_db, ddl))

        cfg = BackupConfig(
            backup_dir=tmp_path, conn=src, environment="testing",
            retention=RetentionPolicy(7, 4, 6), require_encryption=True,
        )
        meta = create_backup(cfg, key)
        assert meta.outcome == "success"
        verify_backup(cfg, key, meta)

        report = restore_to_disposable(cfg, key, meta, target_db, drop_after=True)
        assert report.passed, report.error or [c.detail for c in report.checks if not c.ok]
        assert report.alembic_version == "c3f9a1d7e2b4"
        assert report.duration_seconds is not None
        assert report.table_counts.get("organizations", 0) >= 1
    finally:
        run(build_drop_database(admin_conn, source_db))
        run(build_drop_database(admin_conn, target_db))
