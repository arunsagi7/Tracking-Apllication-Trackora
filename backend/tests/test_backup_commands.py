"""Command builders: custom format, password never in argv, identifier safety, URL decoding."""

import pytest

from app.backup.commands import (
    build_create_database,
    build_drop_database,
    build_pg_dump,
    build_pg_restore_into,
    build_pg_restore_list,
    build_psql_query,
)
from app.backup.dburl import parse_database_url

CONN = parse_database_url("postgresql+psycopg://trackora:s3cr%21et@db.internal:6543/trackora_dev")


def test_url_parsing_decodes_password_and_strips_driver():
    assert CONN.password == "s3cr!et"
    assert CONN.host == "db.internal" and CONN.port == 6543
    assert CONN.user == "trackora" and CONN.dbname == "trackora_dev"
    assert "s3cr!et" not in CONN.redacted()


def test_pg_dump_is_custom_format_without_password_in_argv():
    cmd = build_pg_dump(CONN, "/backups/x.dump")
    assert cmd.argv[cmd.argv.index("-F") + 1] == "c"
    assert "--no-password" in cmd.argv
    assert cmd.env["PGPASSWORD"] == "s3cr!et"
    assert all("s3cr!et" not in a for a in cmd.argv)


def test_pg_restore_into_is_atomic_and_passwordless_argv():
    cmd = build_pg_restore_into(CONN, "trackora_restore_test", "/b/x.dump")
    assert "--single-transaction" in cmd.argv and "--exit-on-error" in cmd.argv
    assert cmd.argv[cmd.argv.index("-d") + 1] == "trackora_restore_test"
    assert all("s3cr!et" not in a for a in cmd.argv)


def test_pg_restore_list_needs_no_server_or_creds():
    cmd = build_pg_restore_list("/b/x.dump")
    assert cmd.argv == ["pg_restore", "--list", "/b/x.dump"]
    assert cmd.env == {}


def test_create_and_drop_use_maintenance_db_and_quote_identifier():
    c = build_create_database(CONN, "trackora_restore_test")
    assert c.argv[c.argv.index("-d") + 1] == "postgres"
    assert 'CREATE DATABASE "trackora_restore_test";' in c.argv
    d = build_drop_database(CONN, "trackora_restore_test")
    assert 'DROP DATABASE IF EXISTS "trackora_restore_test";' in d.argv


@pytest.mark.parametrize("bad", ['evil"; DROP DATABASE postgres;--', "a" * 64, "", "with\x00null"])
def test_malicious_identifiers_rejected(bad):
    with pytest.raises(ValueError):
        build_create_database(CONN, bad)


# ---- F3: preserve libpq connection params (sslmode etc.), never in argv ---------------------
RAILWAY = parse_database_url(
    "postgresql+psycopg://u:p%40ss@region.railway.app:5432/railway?sslmode=require&connect_timeout=8"
)


def test_query_params_are_preserved_and_mapped_to_env():
    assert RAILWAY.params["sslmode"] == "require"
    cmd = build_pg_dump(RAILWAY, "/b/x.dump")
    assert cmd.env["PGSSLMODE"] == "require"
    assert cmd.env["PGCONNECT_TIMEOUT"] == "8"
    assert cmd.env["PGPASSWORD"] == "p@ss"
    # neither the password nor the libpq options leak into argv
    assert all("p@ss" not in a and "require" not in a for a in cmd.argv)


def test_params_survive_with_dbname_for_restore_and_queries():
    cmd = build_pg_restore_into(RAILWAY, "trackora_restore_test", "/b/x.dump")
    assert cmd.env["PGSSLMODE"] == "require"
    q = build_psql_query(RAILWAY, "trackora_restore_test", "SELECT 1")
    assert q.env["PGSSLMODE"] == "require" and q.env["PGPASSWORD"] == "p@ss"


def test_percent_encoded_params_are_decoded():
    c = parse_database_url("postgresql://u:p@h:5432/db?options=%2Dc%20statement_timeout%3D5000")
    assert c.params["options"] == "-c statement_timeout=5000"
    assert build_pg_dump(c, "/b/x").env["PGOPTIONS"] == "-c statement_timeout=5000"


# ---- F11: system databases refused for CREATE and DROP -------------------------------------
@pytest.mark.parametrize("sysdb", ["postgres", "template0", "template1"])
def test_system_databases_refused_for_create_and_drop(sysdb):
    from app.backup.commands import SystemDatabaseError, build_create_database, build_drop_database
    with pytest.raises(SystemDatabaseError):
        build_create_database(CONN, sysdb)
    with pytest.raises(SystemDatabaseError):
        build_drop_database(CONN, sysdb)
