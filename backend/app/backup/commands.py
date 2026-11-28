"""Build argv and environment for the PostgreSQL client tools.

The database password is NEVER placed on the command line (argv is visible to any local user via
``ps``). It is returned separately as a ``PGPASSWORD`` environment overlay for the subprocess, and
``--no-password`` is always passed so a tool fails fast rather than blocking on an interactive
prompt. Preserved libpq options (sslmode, connect_timeout, ...) are forwarded as PG* env vars too.
These builders are pure functions (no subprocess, no I/O) so they are trivially testable.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.backup.dburl import PgConnInfo

# PostgreSQL system databases that must never be dropped by this toolkit.
SYSTEM_DATABASES = frozenset({"postgres", "template0", "template1"})


class SystemDatabaseError(ValueError):
    """A destructive operation targeted a PostgreSQL system database. Refused."""


@dataclass(frozen=True)
class Command:
    argv: list[str]
    env: dict[str, str]   # overlay to merge onto os.environ for the subprocess (may hold PGPASSWORD)

    def redacted_argv(self) -> list[str]:
        """argv is already password-free; returned as-is for logging."""
        return list(self.argv)


def _conn_env(conn: PgConnInfo) -> dict[str, str]:
    """Build the subprocess environment overlay: non-secret libpq options plus the password.

    Secrets (the DB password, and a TLS key passphrase if supplied) go ONLY into the environment,
    never argv. Non-secret options (sslmode, sslrootcert, connect_timeout, ...) come from the URL.
    """
    env: dict[str, str] = dict(conn.libpq_env())
    if conn.password:
        env["PGPASSWORD"] = conn.password
    sslpassword = conn.params.get("sslpassword")
    if sslpassword:
        env["PGSSLPASSWORD"] = sslpassword
    return env


def _conn_flags(conn: PgConnInfo) -> list[str]:
    return ["-h", conn.host, "-p", str(conn.port), "-U", conn.user, "--no-password"]


def build_pg_dump(conn: PgConnInfo, out_path: str, pg_dump: str = "pg_dump") -> Command:
    """Full database dump in PostgreSQL custom format (-Fc): compressed, selective-restore capable."""
    argv = [pg_dump, *_conn_flags(conn), "-d", conn.dbname, "-F", "c", "-f", out_path]
    return Command(argv=argv, env=_conn_env(conn))


def build_pg_restore_list(archive_path: str, pg_restore: str = "pg_restore") -> Command:
    """List an archive's table of contents. Parses only the file, needs no server; used to prove
    the archive is a well-formed, readable custom-format dump."""
    return Command(argv=[pg_restore, "--list", archive_path], env={})


def build_pg_restore_into(
    conn: PgConnInfo, target_dbname: str, archive_path: str, pg_restore: str = "pg_restore"
) -> Command:
    """Restore an archive into ``target_dbname`` atomically (single transaction, stop on first error)."""
    target = conn.with_dbname(target_dbname)
    argv = [
        pg_restore,
        *_conn_flags(target),
        "-d", target_dbname,
        "--single-transaction",
        "--exit-on-error",
        archive_path,
    ]
    return Command(argv=argv, env=_conn_env(target))


def _validate_identifier(name: str) -> str:
    if not name or '"' in name or "\x00" in name or len(name) > 63:
        raise ValueError("invalid database identifier")
    return name


def build_create_database(conn: PgConnInfo, new_dbname: str, psql: str = "psql") -> Command:
    """CREATE DATABASE via the ``postgres`` maintenance DB. Identifier is validated and quoted."""
    _validate_identifier(new_dbname)
    if new_dbname in SYSTEM_DATABASES:
        raise SystemDatabaseError(f"refusing to CREATE over system database '{new_dbname}'")
    admin = conn.with_dbname("postgres")
    sql = f'CREATE DATABASE "{new_dbname}";'
    argv = [psql, *_conn_flags(admin), "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql]
    return Command(argv=argv, env=_conn_env(admin))


def build_drop_database(conn: PgConnInfo, dbname: str, psql: str = "psql") -> Command:
    """DROP DATABASE (IF EXISTS) via the ``postgres`` maintenance DB. Caller enforces safety guards.

    Defense-in-depth: a PostgreSQL system database is refused here as well, independent of the
    higher-level restore-target guard."""
    _validate_identifier(dbname)
    if dbname in SYSTEM_DATABASES:
        raise SystemDatabaseError(f"refusing to DROP system database '{dbname}'")
    admin = conn.with_dbname("postgres")
    sql = f'DROP DATABASE IF EXISTS "{dbname}";'
    argv = [psql, *_conn_flags(admin), "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql]
    return Command(argv=argv, env=_conn_env(admin))


def build_psql_query(conn: PgConnInfo, dbname: str, sql: str, psql: str = "psql") -> Command:
    """Run a read query against ``dbname``; tuples-only, unaligned, for easy parsing."""
    target = conn.with_dbname(dbname)
    argv = [psql, *_conn_flags(target), "-d", dbname, "-v", "ON_ERROR_STOP=1",
            "-t", "-A", "-F", "|", "-c", sql]
    return Command(argv=argv, env=_conn_env(target))
