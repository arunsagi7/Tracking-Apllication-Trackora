"""Parse a SQLAlchemy/libpq PostgreSQL URL into its parts, decoding percent-escapes.

Deliberately stdlib-only (no SQLAlchemy import) so the backup core stays importable and
testable without the full application stack. urllib's ``urlsplit`` does NOT percent-decode
userinfo, so the password is decoded explicitly here - the same bug that bit an earlier
phase when a raw ``urlparse().password`` was handed to psycopg.

Query parameters (e.g. ``?sslmode=require`` on managed Postgres/Railway) are preserved and later
translated to ``PG*`` environment variables for the client tools, so TLS and other libpq options
are not silently dropped. Secrets are never placed in argv.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from urllib.parse import parse_qsl, unquote, urlsplit

# libpq query parameters we forward, mapped to their PG* environment-variable names. These are all
# non-secret connection options; the password is handled separately via PGPASSWORD.
_LIBPQ_PARAM_TO_ENV = {
    "sslmode": "PGSSLMODE",
    "sslrootcert": "PGSSLROOTCERT",
    "sslcert": "PGSSLCERT",
    "sslkey": "PGSSLKEY",
    "connect_timeout": "PGCONNECT_TIMEOUT",
    "application_name": "PGAPPNAME",
    "options": "PGOPTIONS",
    "target_session_attrs": "PGTARGETSESSIONATTRS",
    "gssencmode": "PGGSSENCMODE",
}


@dataclass(frozen=True)
class PgConnInfo:
    """libpq connection parameters. ``password`` is never included in argv or logs."""

    host: str
    port: int
    user: str
    password: str | None
    dbname: str
    params: dict = field(default_factory=dict)   # preserved query params (sslmode, etc.)

    def with_dbname(self, dbname: str) -> "PgConnInfo":
        return PgConnInfo(self.host, self.port, self.user, self.password, dbname, dict(self.params))

    def redacted(self) -> str:
        """A log-safe description that never reveals the password."""
        return f"{self.user}@{self.host}:{self.port}/{self.dbname}"

    def libpq_env(self) -> dict:
        """Translate preserved query params into PG* environment variables (no secrets).

        Unknown params are ignored for env purposes but kept in ``params``. ``sslpassword`` (a
        libpq TLS key passphrase) is a secret and, like the DB password, is never placed here or in
        argv; if present it is surfaced via PGSSLPASSWORD by the caller's env overlay only.
        """
        env: dict[str, str] = {}
        for key, value in self.params.items():
            env_name = _LIBPQ_PARAM_TO_ENV.get(key.lower())
            if env_name and value:
                env[env_name] = value
        return env


def parse_database_url(url: str) -> PgConnInfo:
    """Parse ``postgresql[+driver]://user:pass@host:port/dbname?params`` into PgConnInfo.

    The optional ``+driver`` suffix (e.g. ``+psycopg``) is stripped: libpq tools such as
    pg_dump do not understand it. Percent-escapes in user, password, dbname and params are decoded.
    """
    if "://" not in url:
        raise ValueError("DATABASE_URL is not a URL")
    scheme, _, rest = url.partition("://")
    base_scheme = scheme.split("+", 1)[0].lower()
    if base_scheme not in ("postgresql", "postgres"):
        raise ValueError("DATABASE_URL must be a PostgreSQL URL")
    split = urlsplit(f"postgresql://{rest}")
    host = split.hostname or "localhost"
    port = split.port or 5432
    user = unquote(split.username) if split.username else "postgres"
    password = unquote(split.password) if split.password else None
    dbname = unquote(split.path.lstrip("/")) if split.path.lstrip("/") else user
    # parse_qsl already percent-decodes keys and values.
    params = {k: v for k, v in parse_qsl(split.query, keep_blank_values=False)}
    return PgConnInfo(host=host, port=port, user=user, password=password, dbname=dbname, params=params)
