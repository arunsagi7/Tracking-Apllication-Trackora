"""Backup orchestration: dump -> checksum -> encrypt -> record -> verify -> prune.

Ordering is chosen for safety:
  * The dump is written to a private temp file, checksummed, then encrypted into the archive. The
    plaintext temp file is deleted immediately afterwards, so an unencrypted dump never lingers.
  * Metadata is written as soon as the archive exists (outcome=success, verified=False), so a crash
    mid-verify still leaves a discoverable, consistent record.
  * Verification (archive checksum re-read + ``pg_restore --list`` parse) then flips verified=True.
  * Pruning runs LAST and only ever deletes backups the retention policy clears - which, by its
    rules, requires a newer verified backup to exist. A failed backup never triggers pruning.

Backup ids are collision-resistant (UTC to the microsecond + a random suffix, F2) and creation
refuses to overwrite an existing archive or sidecar. Leftover temp/.part files from interrupted
runs are swept on a configurable age threshold (F6). The backup directory and archive targets are
checked against symlinks (F9). Missing client binaries are recorded as failures and alerted (F4).
"""

from __future__ import annotations

import logging
import os
import secrets
import stat
import tempfile
import time
from datetime import timedelta
from pathlib import Path

from app.backup import alerts
from app.backup.checksum import sha256_file
from app.backup.commands import Command, build_pg_dump, build_pg_restore_list
from app.backup.config import BackupConfig
from app.backup.crypto import EncryptionKey, encrypt_file
from app.backup.metadata import BackupMetadata, load_all, utcnow
from app.backup.pathsafe import ensure_safe_dir, ensure_safe_target
from app.backup.process import ToolNotFound, run
from app.backup.retention import classify_tier, select_for_deletion

logger = logging.getLogger("trackora.backup")

_TEMP_PREFIXES = (".",)  # mkstemp temps we create all begin with a dot


class BackupError(RuntimeError):
    pass


def _new_backup_id(now) -> str:
    """Collision-resistant, lexicographically time-sortable id: UTC microseconds + random suffix."""
    return f"{now:%Y%m%dT%H%M%S}{now.microsecond:06d}Z-{secrets.token_hex(4)}"


def _pg_dump_version(cfg: BackupConfig) -> str:
    res = run(Command(argv=[cfg.pg_dump_path, "--version"], env={}), timeout=30)
    return (res.stdout or res.stderr).strip() or "unknown"


def sweep_stale_temp(cfg: BackupConfig, now=None) -> list[str]:
    """Remove leftover *.part and private temp dump files older than the configured threshold.

    Only touches our own temp artifacts (dot-prefixed temps and ``*.part``); never a real archive
    or sidecar, and never files younger than the threshold (which may belong to an active run)."""
    now = now or utcnow()
    cutoff = (now - timedelta(hours=cfg.stale_temp_hours)).timestamp()
    removed: list[str] = []
    for directory in (cfg.backup_dir, cfg.metadata_dir):
        if not directory.exists():
            continue
        for p in directory.iterdir():
            if not p.is_file():
                continue
            name = p.name
            is_temp = name.endswith(".part") or (name.startswith(".") and name.endswith(".dump"))
            if not is_temp:
                continue
            try:
                if p.stat().st_mtime < cutoff:
                    p.unlink()
                    removed.append(name)
            except OSError as exc:
                logger.warning("could not sweep stale temp %s: %s", name, exc)
    if removed:
        logger.info("swept %d stale temp file(s)", len(removed))
    return removed


def create_backup(cfg: BackupConfig, key: EncryptionKey | None, now=None) -> BackupMetadata:
    now = now or utcnow()
    backup_id = _new_backup_id(now)
    cfg.backup_dir.mkdir(parents=True, exist_ok=True)
    cfg.metadata_dir.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(cfg.backup_dir, stat.S_IRWXU)  # 0700: backups are private to the owner
    except OSError:
        pass
    ensure_safe_dir(cfg.backup_dir)  # F9: refuse a symlinked backup directory

    sweep_stale_temp(cfg, now)  # F6

    existing = load_all(cfg.metadata_dir)
    tier = classify_tier(now, existing)
    encrypted = key is not None
    if cfg.require_encryption and not encrypted:
        raise BackupError("encryption is required but no backup key is configured")

    archive_name = f"{backup_id}.dump" + (".enc" if encrypted else "")
    archive_path = cfg.backup_dir / archive_name
    sidecar_path = cfg.metadata_dir / f"{backup_id}.json"
    # F2: never overwrite an existing archive/sidecar (defense-in-depth beyond the random id).
    if archive_path.exists() or sidecar_path.exists():
        raise BackupError(f"backup id {backup_id} already exists; refusing to overwrite")
    ensure_safe_target(cfg.backup_dir, archive_path)  # F9

    started = time.monotonic()

    def _fail(msg: str) -> "BackupMetadata":
        meta = BackupMetadata(
            backup_id=backup_id, created_at=now.isoformat(), tier=tier, archive_name=archive_name,
            dump_format="custom", encrypted=encrypted, encryption="AES-256-GCM" if encrypted else "none",
            sha256="", plaintext_sha256="", size_bytes=0, plaintext_size_bytes=0,
            database=cfg.conn.redacted(), pg_dump_version="", environment=cfg.environment,
            outcome="failed", verified=False, duration_seconds=round(time.monotonic() - started, 3),
            error=msg,
        )
        meta.write(cfg.metadata_dir)
        alerts.notify_failure(f"backup {backup_id} failed: {msg} [{cfg.conn.redacted()}]", cfg.alert_command)
        return meta

    tmp_fd, tmp_name = tempfile.mkstemp(prefix=f".{backup_id}.", suffix=".dump", dir=cfg.backup_dir)
    os.close(tmp_fd)
    tmp_path = Path(tmp_name)
    try:
        try:
            version = _pg_dump_version(cfg)
            dump_cmd = build_pg_dump(cfg.conn, str(tmp_path), cfg.pg_dump_path)
            logger.info("dumping %s -> %s", cfg.conn.redacted(), archive_name)
            res = run(dump_cmd, timeout=6 * 3600)
        except ToolNotFound as exc:  # F4: missing pg_dump recorded + alerted, not a bare traceback
            meta = _fail(f"required tool missing: {exc}")
            raise BackupError(meta.error or "pg_dump missing") from exc
        if not res.ok:
            tail = (res.stderr or "").strip().splitlines()[-1:] or [""]
            meta = _fail(f"pg_dump exit {res.returncode}: {tail[0][:200]}")
            raise BackupError(meta.error or "pg_dump failed")

        plaintext_sha = sha256_file(tmp_path)
        plaintext_size = tmp_path.stat().st_size
        if plaintext_size == 0:
            meta = _fail("pg_dump produced an empty file")
            raise BackupError("empty dump")

        if encrypted:
            encrypt_file(tmp_path, archive_path, key, chunk_size=cfg.chunk_size)  # type: ignore[arg-type]
        else:
            os.replace(tmp_path, archive_path)
            tmp_path = archive_path  # already moved
        try:
            os.chmod(archive_path, stat.S_IRUSR | stat.S_IWUSR)  # 0600
        except OSError:
            pass

        archive_sha = sha256_file(archive_path)
        archive_size = archive_path.stat().st_size
        meta = BackupMetadata(
            backup_id=backup_id, created_at=now.isoformat(), tier=tier, archive_name=archive_name,
            dump_format="custom", encrypted=encrypted,
            encryption="AES-256-GCM" if encrypted else "none",
            sha256=archive_sha, plaintext_sha256=plaintext_sha, size_bytes=archive_size,
            plaintext_size_bytes=plaintext_size, database=cfg.conn.redacted(),
            pg_dump_version=version, environment=cfg.environment, outcome="success",
            verified=False, duration_seconds=round(time.monotonic() - started, 3),
        )
        meta.write(cfg.metadata_dir)
        logger.info("backup %s created (%d bytes, tier=%s)", backup_id, archive_size, tier)
        return meta
    finally:
        if tmp_path.exists() and tmp_path != archive_path:
            try:
                tmp_path.unlink()
            except OSError:
                pass


def verify_backup(cfg: BackupConfig, key: EncryptionKey | None, meta: BackupMetadata) -> BackupMetadata:
    """Verify integrity without touching any database: the stored archive's checksum must match,
    and (for encrypted archives) it must decrypt to a custom-format dump whose table of contents
    ``pg_restore --list`` can parse. Flips verified=True on success."""
    archive_path = cfg.backup_dir / meta.archive_name
    if not archive_path.exists():
        raise BackupError(f"archive missing: {meta.archive_name}")
    if sha256_file(archive_path) != meta.sha256:
        raise BackupError(f"checksum mismatch for {meta.archive_name} (archive altered or corrupt)")

    list_target = archive_path
    tmp_plain: Path | None = None
    try:
        if meta.encrypted:
            if key is None:
                raise BackupError("archive is encrypted but no key was provided for verification")
            from app.backup.crypto import decrypt_file
            fd, name = tempfile.mkstemp(prefix=f".verify.{meta.backup_id}.", dir=cfg.backup_dir)
            os.close(fd)
            tmp_plain = Path(name)
            decrypt_file(archive_path, tmp_plain, key)
            if sha256_file(tmp_plain) != meta.plaintext_sha256:
                raise BackupError("decrypted plaintext checksum mismatch")
            list_target = tmp_plain
        try:
            res = run(build_pg_restore_list(str(list_target), cfg.pg_restore_path), timeout=600)
        except ToolNotFound as exc:  # F4
            raise BackupError(f"required tool missing: {exc}") from exc
        if not res.ok or not res.stdout.strip():
            raise BackupError("pg_restore --list could not read the archive")
    finally:
        if tmp_plain and tmp_plain.exists():
            try:
                tmp_plain.unlink()
            except OSError:
                pass

    meta.verified = True
    meta.verified_at = utcnow().isoformat()
    meta.write(cfg.metadata_dir)
    logger.info("backup %s verified", meta.backup_id)
    return meta


def prune(cfg: BackupConfig, now=None, dry_run: bool = False) -> dict:
    """Apply retention. Deletes only what the policy clears (which requires a newer verified
    backup to exist). Returns a summary dict for logging/reporting."""
    sweep_stale_temp(cfg, now)  # F6: opportunistic cleanup of interrupted-run debris
    all_meta = load_all(cfg.metadata_dir)
    decision = select_for_deletion(all_meta, cfg.retention, now)
    deleted = []
    for meta in decision.delete:
        if dry_run:
            deleted.append(meta.backup_id)
            continue
        archive = cfg.backup_dir / meta.archive_name
        sidecar = cfg.metadata_dir / f"{meta.backup_id}.json"
        for p in (archive, sidecar):
            try:
                if p.exists():
                    p.unlink()
            except OSError as exc:
                logger.error("could not delete %s: %s", p.name, exc)
        deleted.append(meta.backup_id)
        logger.info("pruned backup %s (%s)", meta.backup_id, decision.reasons.get(meta.backup_id, ""))
    return {
        "kept": [m.backup_id for m in decision.keep],
        "deleted": deleted,
        "reasons": decision.reasons,
        "dry_run": dry_run,
    }
