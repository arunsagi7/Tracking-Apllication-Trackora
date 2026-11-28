"""Backup pipeline (create -> verify -> prune) with cross-platform fake PG tools.

``app.backup.runner.run`` is monkeypatched so no real pg_dump/pg_restore or database is needed;
the fake writes a custom-format-looking dump and answers --version / --list. Runs on any OS.
"""

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from app.backup import runner
from app.backup.config import BackupConfig, RetentionPolicy
from app.backup.crypto import EncryptionKey
from app.backup.dburl import parse_database_url
from app.backup.metadata import load_all
from app.backup.process import ProcResult

CONN = parse_database_url("postgresql+psycopg://trackora:p%40ss@localhost:5432/trackora_dev")


def _key():
    return EncryptionKey.from_base64(EncryptionKey.generate_base64())


def _cfg(tmp_path):
    return BackupConfig(
        backup_dir=tmp_path, conn=CONN, environment="production",
        retention=RetentionPolicy(7, 4, 6), require_encryption=True,
    )


def _fake_run(*, fail_dump=False):
    def run(command, timeout=3600, capture_stdout=True):
        argv = command.argv
        if argv[-1] == "--version":
            return ProcResult(0, "pg_dump (PostgreSQL) 16.4\n", "", argv)
        if "-F" in argv and "c" in argv:  # pg_dump
            if fail_dump:
                return ProcResult(1, "", "pg_dump: error: FATAL: password authentication failed\n", argv)
            out = argv[argv.index("-f") + 1]
            Path(out).write_bytes(b"PGDMP" + b"\x00" * 20000)
            return ProcResult(0, "", "", argv)
        if "--list" in argv:  # pg_restore --list
            return ProcResult(0, "; TOC\n1; 1259 16384 TABLE public organizations trackora\n", "", argv)
        return ProcResult(0, "", "", argv)
    return run


def test_create_verify_produces_encrypted_verified_backup(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "run", _fake_run())
    cfg, key = _cfg(tmp_path), _key()
    m = runner.create_backup(cfg, key, now=datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc))
    assert m.outcome == "success" and m.encrypted and m.archive_name.endswith(".enc")
    archive = tmp_path / m.archive_name
    assert archive.read_bytes()[:5] != b"PGDMP"  # stored ciphertext, not plaintext
    assert not list(tmp_path.glob(f".{m.backup_id}*"))  # no plaintext temp leaked
    v = runner.verify_backup(cfg, key, m)
    assert v.verified and v.verified_at

    sidecar = (cfg.metadata_dir / f"{m.backup_id}.json").read_text()
    assert "p@ss" not in sidecar and "p%40ss" not in sidecar and "PGPASSWORD" not in sidecar


def test_failed_dump_records_failure_without_secrets(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "run", _fake_run(fail_dump=True))
    cfg, key = _cfg(tmp_path), _key()
    with pytest.raises(runner.BackupError):
        runner.create_backup(cfg, key, now=datetime(2026, 11, 27, 11, 0, tzinfo=timezone.utc))
    failed = [m for m in load_all(cfg.metadata_dir) if m.outcome == "failed"]
    assert failed and "password authentication failed" in (failed[0].error or "")
    assert "p@ss" not in (failed[0].error or "")
    assert not (tmp_path / failed[0].archive_name).exists()


def test_require_encryption_blocks_unencrypted(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "run", _fake_run())
    cfg = _cfg(tmp_path)
    with pytest.raises(runner.BackupError):
        runner.create_backup(cfg, None, now=datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc))


def test_prune_removes_superseded_from_disk(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "run", _fake_run())
    cfg, key = _cfg(tmp_path), _key()
    base = datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc)
    for i in range(40, -1, -1):
        m = runner.create_backup(cfg, key, now=base - timedelta(days=i))
        runner.verify_backup(cfg, key, m)
    summary = runner.prune(cfg, now=base)
    assert summary["deleted"], "old backups should be pruned"
    for bid in summary["deleted"]:
        assert not list(tmp_path.glob(f"{bid}*"))
    remaining = load_all(cfg.metadata_dir)
    assert len(remaining) == len(summary["kept"])
    assert any(m.verified for m in remaining)


# ---- F2: collision-resistant ids + no-overwrite guard --------------------------------------
def test_same_microsecond_backups_get_distinct_ids(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "run", _fake_run())
    cfg, key = _cfg(tmp_path), _key()
    now = datetime(2026, 11, 27, 10, 0, 0, 123456, tzinfo=timezone.utc)
    m1 = runner.create_backup(cfg, key, now=now)
    m2 = runner.create_backup(cfg, key, now=now)  # identical timestamp
    assert m1.backup_id != m2.backup_id
    assert (tmp_path / m1.archive_name).exists() and (tmp_path / m2.archive_name).exists()
    assert len(load_all(cfg.metadata_dir)) == 2


def test_overwrite_is_refused(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "run", _fake_run())
    # force a fixed random suffix so two runs collide on id
    monkeypatch.setattr(runner.secrets, "token_hex", lambda n: "deadbeef")
    cfg, key = _cfg(tmp_path), _key()
    now = datetime(2026, 11, 27, 10, 0, 0, 1, tzinfo=timezone.utc)
    runner.create_backup(cfg, key, now=now)
    with pytest.raises(runner.BackupError, match="already exists"):
        runner.create_backup(cfg, key, now=now)


# ---- F4: missing client binaries ------------------------------------------------------------
def test_missing_pg_dump_records_failure_and_raises(tmp_path, monkeypatch):
    def raise_missing(command, timeout=3600, capture_stdout=True):
        from app.backup.process import ToolNotFound
        raise ToolNotFound("pg_dump not found on PATH")
    monkeypatch.setattr(runner, "run", raise_missing)
    cfg, key = _cfg(tmp_path), _key()
    with pytest.raises(runner.BackupError, match="tool missing"):
        runner.create_backup(cfg, key, now=datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc))
    failed = [m for m in load_all(cfg.metadata_dir) if m.outcome == "failed"]
    assert failed and "tool missing" in (failed[0].error or "")


def test_missing_pg_restore_fails_verification(tmp_path, monkeypatch):
    # dump succeeds, but pg_restore --list binary is missing during verify
    from app.backup.process import ToolNotFound

    def run_with_missing_restore(command, timeout=3600, capture_stdout=True):
        argv = command.argv
        if argv[-1] == "--version":
            return ProcResult(0, "pg_dump (PostgreSQL) 16.4\n", "", argv)
        if "-F" in argv and "c" in argv:
            Path(argv[argv.index("-f") + 1]).write_bytes(b"PGDMP" + b"\x00" * 1000)
            return ProcResult(0, "", "", argv)
        if "--list" in argv:
            raise ToolNotFound("pg_restore not found on PATH")
        return ProcResult(0, "", "", argv)
    monkeypatch.setattr(runner, "run", run_with_missing_restore)
    cfg, key = _cfg(tmp_path), _key()
    m = runner.create_backup(cfg, key, now=datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc))
    with pytest.raises(runner.BackupError, match="tool missing"):
        runner.verify_backup(cfg, key, m)


# ---- F6: stale temp sweep -------------------------------------------------------------------
def test_sweep_removes_old_temp_but_keeps_recent(tmp_path, monkeypatch):
    import os
    cfg = _cfg(tmp_path)
    cfg.backup_dir.mkdir(parents=True, exist_ok=True)
    cfg.metadata_dir.mkdir(parents=True, exist_ok=True)
    old_part = tmp_path / "20261101T000000Z.dump.enc.part"
    old_tmp = tmp_path / ".20261101T000000Z.abcd.dump"
    recent_part = tmp_path / "20261127T100000Z.dump.enc.part"
    real_archive = tmp_path / "20261127T100000Z.dump.enc"
    for p in (old_part, old_tmp, recent_part, real_archive):
        p.write_bytes(b"x")
    # Derive every mtime from the same logical clock as ``now`` so the test is deterministic
    # regardless of the real date (otherwise a hardcoded ``now`` drifts from wall-clock mtimes).
    base = datetime(2026, 11, 27, 12, 0, tzinfo=timezone.utc)
    old_epoch = (base - timedelta(hours=40)).timestamp()  # older than the default 24h threshold
    for p in (old_part, old_tmp):
        os.utime(p, (old_epoch, old_epoch))
    for p in (recent_part, real_archive):
        os.utime(p, (base.timestamp(), base.timestamp()))
    removed = runner.sweep_stale_temp(cfg, now=base)
    assert old_part.name in removed and old_tmp.name in removed
    assert recent_part.exists(), "recent temp (possibly active) must be kept"
    assert real_archive.exists(), "a real archive must never be swept"


# ---- F9: symlinked backup directory refused -------------------------------------------------
def test_symlinked_backup_dir_refused(tmp_path, monkeypatch):
    import os
    monkeypatch.setattr(runner, "run", _fake_run())
    real = tmp_path / "real_backups"
    real.mkdir()
    link = tmp_path / "linked_backups"
    try:
        os.symlink(real, link)
    except (OSError, NotImplementedError):
        pytest.skip("symlinks not supported on this platform")
    from app.backup.pathsafe import UnsafePathError
    cfg = BackupConfig(backup_dir=link, conn=CONN, environment="production",
                       retention=RetentionPolicy(7, 4, 6), require_encryption=True)
    with pytest.raises(UnsafePathError):
        runner.create_backup(cfg, _key(), now=datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc))
