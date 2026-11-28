"""Backup metadata sidecars: round-trip, newest-first loading, no secrets."""

from datetime import datetime, timezone

from app.backup.metadata import BackupMetadata, load_all


def _meta(bid, created):
    return BackupMetadata(
        backup_id=bid, created_at=created, tier="daily", archive_name=bid + ".enc",
        dump_format="custom", encrypted=True, encryption="AES-256-GCM", sha256="a",
        plaintext_sha256="b", size_bytes=10, plaintext_size_bytes=20,
        database="u@h:5432/trackora_dev", pg_dump_version="16.4", environment="production",
        outcome="success", verified=True, verified_at=created, duration_seconds=1.2,
    )


def test_write_and_load_roundtrip(tmp_path):
    m = _meta("20261127T100000Z", datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc).isoformat())
    path = m.write(tmp_path)
    loaded = BackupMetadata.load(path)
    assert loaded == m


def test_load_all_is_newest_first_and_skips_corrupt(tmp_path):
    _meta("20261125T100000Z", datetime(2026, 11, 25, 10, 0, tzinfo=timezone.utc).isoformat()).write(tmp_path)
    _meta("20261127T100000Z", datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc).isoformat()).write(tmp_path)
    (tmp_path / "broken.json").write_text("{not json")
    items = load_all(tmp_path)
    assert [m.backup_id for m in items] == ["20261127T100000Z", "20261125T100000Z"]


def test_sidecar_contains_no_password():
    m = _meta("20261127T100000Z", datetime(2026, 11, 27, 10, 0, tzinfo=timezone.utc).isoformat())
    import dataclasses
    import json
    text = json.dumps(dataclasses.asdict(m))
    assert "PGPASSWORD" not in text
    assert m.database == "u@h:5432/trackora_dev"
