"""Command-line interface for the backup toolkit: ``python -m app.backup <command>``.

Reads configuration from the environment (TRACKORA_BACKUP_* and DATABASE_URL). The encryption key
comes from TRACKORA_BACKUP_ENCRYPTION_KEY. Designed to be run from cron, systemd timers, a Railway
cron service, or Windows Task Scheduler - see docs/database/BACKUP_ARCHITECTURE.md.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from app.backup import alerts
from app.backup.config import BackupConfig
from app.backup.crypto import BackupEncryptionNotConfigured, EncryptionKey
from app.backup.locking import BackupLock, BackupLockHeld
from app.backup.metadata import load_all
from app.backup.migrations_info import discover_head, load_revisions
from app.backup.process import ToolNotFound
from app.backup.restore import restore_to_disposable
from app.backup.runner import BackupError, create_backup, prune, verify_backup

# backend/migrations/versions, relative to this file (app/backup/cli.py -> parents[2] == backend).
_MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "migrations" / "versions"


def _load_key(cfg: BackupConfig) -> EncryptionKey | None:
    try:
        return EncryptionKey.from_env()
    except BackupEncryptionNotConfigured:
        if cfg.require_encryption:
            raise
        return None


def _lock(cfg: BackupConfig) -> BackupLock:
    cfg.backup_dir.mkdir(parents=True, exist_ok=True)
    return BackupLock(cfg.backup_dir / ".backup.lock")


def _cmd_backup(cfg: BackupConfig, args) -> int:
    key = _load_key(cfg)
    try:
        with _lock(cfg):  # F5: one exclusive run covers create + verify + prune
            meta = create_backup(cfg, key)
            verify_backup(cfg, key, meta)
            summary = prune(cfg, dry_run=args.no_prune)
    except BackupLockHeld as exc:
        print(f"another backup run is in progress: {exc}", file=sys.stderr)
        return 3
    except (BackupError, ToolNotFound) as exc:  # F4: clean failure, non-zero exit
        print(f"backup failed: {exc}", file=sys.stderr)
        return 2
    print(json.dumps({"backup": meta.backup_id, "verified": meta.verified,
                      "pruned": summary["deleted"]}, indent=2))
    return 0


def _cmd_verify(cfg: BackupConfig, args) -> int:
    key = _load_key(cfg)
    metas = load_all(cfg.metadata_dir)
    if args.id:
        metas = [m for m in metas if m.backup_id == args.id]
        if not metas:
            print(f"no backup with id {args.id}", file=sys.stderr)
            return 1
    elif not args.all:
        metas = metas[:1]
    failed = 0
    for m in metas:
        try:
            verify_backup(cfg, key, m)
            print(f"{m.backup_id}: VERIFIED")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            print(f"{m.backup_id}: FAILED - {exc}", file=sys.stderr)
    return 1 if failed else 0


def _cmd_list(cfg: BackupConfig, args) -> int:
    metas = load_all(cfg.metadata_dir)
    rows = [{"id": m.backup_id, "tier": m.tier, "outcome": m.outcome, "verified": m.verified,
             "size_bytes": m.size_bytes, "encrypted": m.encrypted, "created_at": m.created_at}
            for m in metas]
    print(json.dumps(rows, indent=2))
    return 0


def _cmd_prune(cfg: BackupConfig, args) -> int:
    try:
        with _lock(cfg):  # F5: never prune while a backup run holds the lock
            summary = prune(cfg, dry_run=args.dry_run)
    except BackupLockHeld as exc:
        print(f"another backup run is in progress: {exc}", file=sys.stderr)
        return 3
    print(json.dumps(summary, indent=2))
    return 0


def _cmd_restore(cfg: BackupConfig, args) -> int:
    key = _load_key(cfg)
    metas = [m for m in load_all(cfg.metadata_dir) if m.backup_id == args.id]
    if not metas:
        print(f"no backup with id {args.id}", file=sys.stderr)
        return 1
    revisions = load_revisions(_MIGRATIONS_DIR)
    report = restore_to_disposable(
        cfg, key, metas[0], args.target,
        approved=args.approve, drop_existing=args.drop_existing, drop_after=not args.keep,
        expected_head=discover_head(_MIGRATIONS_DIR), known_revisions=set(revisions),
    )
    print(json.dumps({
        "backup_id": report.backup_id, "target_db": report.target_db, "outcome": report.outcome,
        "passed": report.passed, "duration_seconds": report.duration_seconds,
        "alembic_version": report.alembic_version, "table_counts": report.table_counts,
        "checks": [{"name": c.name, "ok": c.ok, "detail": c.detail} for c in report.checks],
        "error": report.error,
    }, indent=2))
    return 0 if report.passed else 2


def _cmd_gen_key(cfg: BackupConfig, args) -> int:
    print(EncryptionKey.generate_base64())
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="python -m app.backup", description="Trackora backup toolkit")
    sub = p.add_subparsers(dest="command", required=True)

    b = sub.add_parser("backup", help="create + verify + prune a backup")
    b.add_argument("--no-prune", action="store_true", help="skip pruning (dry-run prune only)")
    b.set_defaults(func=_cmd_backup)

    v = sub.add_parser("verify", help="verify backup integrity (no database touched)")
    v.add_argument("--id", help="verify a specific backup id")
    v.add_argument("--all", action="store_true", help="verify every backup")
    v.set_defaults(func=_cmd_verify)

    sub.add_parser("list", help="list backups as JSON").set_defaults(func=_cmd_list)

    pr = sub.add_parser("prune", help="apply retention policy")
    pr.add_argument("--dry-run", action="store_true", help="show what would be deleted")
    pr.set_defaults(func=_cmd_prune)

    r = sub.add_parser("restore", help="restore into a DISPOSABLE database and verify")
    r.add_argument("--id", required=True, help="backup id to restore")
    r.add_argument("--target", required=True, help="disposable target database name")
    r.add_argument("--approve", action="store_true", help="human approval to drop an existing DB")
    r.add_argument("--drop-existing", action="store_true", help="drop the target DB first (needs --approve)")
    r.add_argument("--keep", action="store_true", help="keep the disposable DB after verifying")
    r.set_defaults(func=_cmd_restore)

    sub.add_parser("gen-key", help="generate a Base64 256-bit backup encryption key").set_defaults(func=_cmd_gen_key)
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    cfg = BackupConfig.from_env()
    alerts.configure_file_logging(cfg.log_file)
    return args.func(cfg, args)


if __name__ == "__main__":
    raise SystemExit(main())
