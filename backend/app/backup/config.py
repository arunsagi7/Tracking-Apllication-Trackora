"""Backup configuration, read from the environment with the ``TRACKORA_BACKUP_`` prefix.

Kept stdlib-only and self-contained (no pydantic / app.core.config import) so the backup core
is importable and testable without the full app. The database to dump is taken from the app's
own ``DATABASE_URL`` so there is one source of truth for the connection.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from app.backup.dburl import PgConnInfo, parse_database_url


def _int(env: dict[str, str], name: str, default: int, *, lo: int, hi: int) -> int:
    raw = env.get(name)
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be an integer") from exc
    if not (lo <= value <= hi):
        raise ValueError(f"{name} must be between {lo} and {hi}")
    return value


@dataclass(frozen=True)
class RetentionPolicy:
    daily_days: int = 7       # keep one backup per day for this many days
    weekly_weeks: int = 4     # then one per ISO week for this many weeks
    monthly_months: int = 6   # then one per calendar month for this many months

    @classmethod
    def from_env(cls, env: dict[str, str]) -> "RetentionPolicy":
        return cls(
            daily_days=_int(env, "TRACKORA_BACKUP_RETENTION_DAILY_DAYS", 7, lo=1, hi=3650),
            weekly_weeks=_int(env, "TRACKORA_BACKUP_RETENTION_WEEKLY_WEEKS", 4, lo=0, hi=520),
            monthly_months=_int(env, "TRACKORA_BACKUP_RETENTION_MONTHLY_MONTHS", 6, lo=0, hi=120),
        )


@dataclass(frozen=True)
class BackupConfig:
    backup_dir: Path
    conn: PgConnInfo
    environment: str
    retention: RetentionPolicy = field(default_factory=RetentionPolicy)
    pg_dump_path: str = "pg_dump"
    pg_restore_path: str = "pg_restore"
    psql_path: str = "psql"
    chunk_size: int = 4 * 1024 * 1024
    dump_jobs: int = 1                     # pg_dump -j (directory format only; 1 = plain custom format)
    require_encryption: bool = True
    alert_command: str | None = None       # optional shell command run on failure (no secrets passed)
    log_file: Path | None = None
    stale_temp_hours: int = 24             # age after which leftover *.part / temp dumps are swept

    @property
    def metadata_dir(self) -> Path:
        return self.backup_dir / "metadata"

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> "BackupConfig":
        src = dict(env if env is not None else os.environ)
        database_url = src.get("DATABASE_URL")
        if not database_url:
            raise ValueError("DATABASE_URL is required to locate the database to back up")
        backup_dir = Path(src.get("TRACKORA_BACKUP_DIR", "backups")).expanduser()
        log_file = src.get("TRACKORA_BACKUP_LOG_FILE")
        return cls(
            backup_dir=backup_dir,
            conn=parse_database_url(database_url),
            environment=src.get("ENVIRONMENT", "development"),
            retention=RetentionPolicy.from_env(src),
            pg_dump_path=src.get("TRACKORA_BACKUP_PG_DUMP", "pg_dump"),
            pg_restore_path=src.get("TRACKORA_BACKUP_PG_RESTORE", "pg_restore"),
            psql_path=src.get("TRACKORA_BACKUP_PSQL", "psql"),
            chunk_size=_int(src, "TRACKORA_BACKUP_CHUNK_BYTES", 4 * 1024 * 1024, lo=4096, hi=1 << 30),
            dump_jobs=_int(src, "TRACKORA_BACKUP_DUMP_JOBS", 1, lo=1, hi=32),
            require_encryption=src.get("TRACKORA_BACKUP_REQUIRE_ENCRYPTION", "true").lower() != "false",
            alert_command=src.get("TRACKORA_BACKUP_ALERT_COMMAND") or None,
            log_file=Path(log_file).expanduser() if log_file else None,
            stale_temp_hours=_int(src, "TRACKORA_BACKUP_STALE_TEMP_HOURS", 24, lo=1, hi=8760),
        )
