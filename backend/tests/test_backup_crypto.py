"""Backup encryption: AES-256-GCM round-trip, tamper, truncation and key handling.

Hermetic: no database, no PostgreSQL binaries, stdlib + cryptography only.
"""

import os

import pytest

from app.backup.crypto import (
    BackupArchiveCorrupt,
    BackupEncryptionNotConfigured,
    EncryptionKey,
    decrypt_file,
    encrypt_file,
)


def _key() -> EncryptionKey:
    return EncryptionKey.from_base64(EncryptionKey.generate_base64())


@pytest.mark.parametrize("size,chunk", [(0, 16), (1, 16), (16, 16), (17, 16), (1000, 128),
                                        (5_000_000, 4 * 1024 * 1024)])
def test_roundtrip_various_sizes(tmp_path, size, chunk):
    key = _key()
    data = os.urandom(size)
    src, enc, dec = tmp_path / "s", tmp_path / "e", tmp_path / "d"
    src.write_bytes(data)
    encrypt_file(src, enc, key, chunk_size=chunk)
    assert enc.read_bytes()[:5] != data[:5] or size == 0  # ciphertext differs from plaintext
    decrypt_file(enc, dec, key)
    assert dec.read_bytes() == data


def test_wrong_key_rejected(tmp_path):
    src, enc, dec = tmp_path / "s", tmp_path / "e", tmp_path / "d"
    src.write_bytes(os.urandom(2048))
    encrypt_file(src, enc, _key())
    with pytest.raises(BackupArchiveCorrupt):
        decrypt_file(enc, dec, _key())


def test_bitflip_tamper_rejected(tmp_path):
    key = _key()
    src, enc, dec = tmp_path / "s", tmp_path / "e", tmp_path / "d"
    src.write_bytes(os.urandom(2048))
    encrypt_file(src, enc, key)
    raw = bytearray(enc.read_bytes())
    raw[-1] ^= 0x01
    enc.write_bytes(raw)
    with pytest.raises(BackupArchiveCorrupt):
        decrypt_file(enc, dec, key)


def test_truncation_rejected(tmp_path):
    key = _key()
    src, enc, dec = tmp_path / "s", tmp_path / "e", tmp_path / "d"
    src.write_bytes(os.urandom(6000))
    encrypt_file(src, enc, key, chunk_size=1024)
    enc.write_bytes(enc.read_bytes()[:-20])
    with pytest.raises(BackupArchiveCorrupt):
        decrypt_file(enc, dec, key)


def test_bad_magic_rejected(tmp_path):
    key = _key()
    bad, dec = tmp_path / "b", tmp_path / "d"
    bad.write_bytes(b"NOPE" + os.urandom(100))
    with pytest.raises(BackupArchiveCorrupt):
        decrypt_file(bad, dec, key)


def test_key_validation():
    with pytest.raises(BackupEncryptionNotConfigured):
        EncryptionKey(b"short")
    with pytest.raises(BackupEncryptionNotConfigured):
        EncryptionKey.from_base64("not-valid-base64!!")
    with pytest.raises(BackupEncryptionNotConfigured):
        EncryptionKey.from_env({})
    k = EncryptionKey.from_env({"TRACKORA_BACKUP_ENCRYPTION_KEY": EncryptionKey.generate_base64()})
    assert len(k.raw) == 32


def test_generated_key_is_256_bit():
    import base64
    assert len(base64.b64decode(EncryptionKey.generate_base64())) == 32


def test_key_with_surrounding_whitespace_is_trimmed():
    # a key sourced from an env file / shell pipe often carries a trailing newline
    raw = EncryptionKey.generate_base64()
    k = EncryptionKey.from_base64(f"  {raw}\n")
    assert len(k.raw) == 32
    with pytest.raises(BackupEncryptionNotConfigured):
        EncryptionKey.from_base64("   \n")
