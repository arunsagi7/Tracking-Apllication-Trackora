"""Backup metadata: a JSON sidecar recorded next to every archive.

The metadata is the source of truth for what exists, when it was taken, whether it was verified,
and its tier (daily/weekly/monthly) for retention. It NEVER contains the database password, the
encryption key, or any connection secret - only a log-safe ``user@host:port/dbname`` descriptor.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path

SCHEMA_VERSION = 1


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class BackupMetadata:
    backup_id: str                 # e.g. 20261127T153000Z
    created_at: str                # ISO-8601 UTC
    tier: str                      # "daily" | "weekly" | "monthly"
    archive_name: str              # file name of the encrypted archive
    dump_format: str               # "custom"
    encrypted: bool
    encryption: str                # "AES-256-GCM" or "none"
    sha256: str                    # checksum of the ENCRYPTED archive as stored on disk
    plaintext_sha256: str          # checksum of the pg_dump output before encryption
    size_bytes: int                # size of the stored (encrypted) archive
    plaintext_size_bytes: int
    database: str                  # log-safe user@host:port/dbname (no password)
    pg_dump_version: str
    environment: str
    outcome: str                   # "success" | "failed"
    verified: bool = False         # integrity verification passed (checksum + pg_restore --list)
    verified_at: str | None = None
    duration_seconds: float | None = None
    error: str | None = None       # short, secret-free message when outcome == "failed"
    schema_version: int = field(default=SCHEMA_VERSION)

    def sidecar_path(self, metadata_dir: Path) -> Path:
        return metadata_dir / f"{self.backup_id}.json"

    def write(self, metadata_dir: Path) -> Path:
        metadata_dir.mkdir(parents=True, exist_ok=True)
        path = self.sidecar_path(metadata_dir)
        tmp = path.with_suffix(".json.part")
        tmp.write_text(json.dumps(asdict(self), indent=2, sort_keys=True), encoding="utf-8")
        tmp.replace(path)
        return path

    @classmethod
    def load(cls, path: Path) -> "BackupMetadata":
        data = json.loads(path.read_text(encoding="utf-8"))
        known = {f for f in cls.__dataclass_fields__}  # type: ignore[attr-defined]
        return cls(**{k: v for k, v in data.items() if k in known})

    @property
    def created_dt(self) -> datetime:
        return datetime.fromisoformat(self.created_at)


def load_all(metadata_dir: Path) -> list[BackupMetadata]:
    """Load every metadata sidecar, newest first. Unreadable sidecars are skipped, not fatal."""
    if not metadata_dir.exists():
        return []
    items: list[BackupMetadata] = []
    for path in sorted(metadata_dir.glob("*.json")):
        try:
            items.append(BackupMetadata.load(path))
        except Exception:  # noqa: BLE001 - a corrupt sidecar must not hide the others
            continue
    items.sort(key=lambda m: m.created_at, reverse=True)
    return items
