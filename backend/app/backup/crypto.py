"""Encryption at rest for backup archives: AES-256-GCM, chunked and streaming.

Design
------
* The key is a separately managed 256-bit secret from ``TRACKORA_BACKUP_ENCRYPTION_KEY``
  (Base64 of 32 bytes), DISTINCT from the database password and from MFA_ENCRYPTION_KEY.
  Losing the DB password does not expose backups; losing the backup key does not expose the DB.
* The file is encrypted in fixed-size chunks, so an arbitrarily large dump is never held whole
  in memory and GCM's per-key data limit is never approached.
* Each chunk gets a fresh random 96-bit nonce and its own GCM tag. The chunk's ordinal index and
  a final-chunk flag are authenticated as AAD, so a chunk cannot be dropped, duplicated, truncated
  or reordered without authentication failing on decrypt.
* A small plaintext header (magic + chunk size) is bound into every chunk's AAD, so it cannot be
  tampered with either. The per-chunk ``final`` flag is stored in the clear for framing but is part
  of the AAD, so flipping it is detected.

Nothing in this module logs keys or plaintext.
"""

from __future__ import annotations

import base64
import os
import struct
from dataclasses import dataclass
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAGIC = b"TRKBKP1\0"              # 8 bytes: format magic + version
NONCE_BYTES = 12                 # 96-bit nonce, recommended for AES-GCM
DEFAULT_CHUNK = 4 * 1024 * 1024  # 4 MiB plaintext per chunk
KEY_ENV = "TRACKORA_BACKUP_ENCRYPTION_KEY"


class BackupEncryptionNotConfigured(RuntimeError):
    """The backup encryption key is missing or not valid 32-byte Base64."""


class BackupArchiveCorrupt(RuntimeError):
    """A chunk failed authentication: wrong key, tampering, truncation or reordering."""


@dataclass(frozen=True)
class EncryptionKey:
    raw: bytes

    def __post_init__(self) -> None:
        if len(self.raw) != 32:
            raise BackupEncryptionNotConfigured("backup key must be 32 bytes (256-bit)")

    @classmethod
    def from_base64(cls, value: str) -> "EncryptionKey":
        # Trim surrounding whitespace/newlines first: keys sourced from an env file or a shell
        # pipeline often carry a trailing newline, which strict Base64 decoding would reject.
        value = (value or "").strip()
        if not value:
            raise BackupEncryptionNotConfigured("backup key is empty")
        try:
            raw = base64.b64decode(value, validate=True)
        except Exception as exc:  # noqa: BLE001 - never echo the key material
            raise BackupEncryptionNotConfigured("backup key must be valid Base64") from exc
        return cls(raw)

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> "EncryptionKey":
        src = env if env is not None else os.environ
        value = src.get(KEY_ENV)
        if not value:
            raise BackupEncryptionNotConfigured(f"{KEY_ENV} is not set")
        return cls.from_base64(value)

    @staticmethod
    def generate_base64() -> str:
        """Generate a fresh Base64 key for operators to store in their secret manager."""
        return base64.b64encode(os.urandom(32)).decode("ascii")


def _header(chunk_size: int) -> bytes:
    return MAGIC + struct.pack(">I", chunk_size)


def _aad(header: bytes, index: int, final: bool) -> bytes:
    return header + struct.pack(">Q?", index, final)


def encrypt_file(src: Path, dst: Path, key: EncryptionKey, chunk_size: int = DEFAULT_CHUNK) -> None:
    """Encrypt ``src`` into ``dst``. Written to a temp file and atomically renamed into place."""
    if chunk_size <= 0:
        raise ValueError("chunk_size must be positive")
    aes = AESGCM(key.raw)
    header = _header(chunk_size)
    tmp = dst.with_suffix(dst.suffix + ".part")
    with src.open("rb") as fin, tmp.open("wb") as fout:
        fout.write(header)
        index = 0
        pending = fin.read(chunk_size)
        while True:
            lookahead = fin.read(chunk_size)
            final = lookahead == b""
            nonce = os.urandom(NONCE_BYTES)
            ct = aes.encrypt(nonce, pending, _aad(header, index, final))
            fout.write(nonce)
            fout.write(struct.pack(">B", 1 if final else 0))
            fout.write(struct.pack(">I", len(ct)))
            fout.write(ct)
            index += 1
            if final:
                break
            pending = lookahead
        fout.flush()
        os.fsync(fout.fileno())
    os.replace(tmp, dst)


def decrypt_file(src: Path, dst: Path, key: EncryptionKey) -> None:
    """Decrypt ``src`` into ``dst``. Raises BackupArchiveCorrupt on any authentication failure."""
    aes = AESGCM(key.raw)
    tmp = dst.with_suffix(dst.suffix + ".part")
    with src.open("rb") as fin:
        magic = fin.read(len(MAGIC))
        if magic != MAGIC:
            raise BackupArchiveCorrupt("not a Trackora backup archive (bad magic)")
        size_bytes = fin.read(4)
        if len(size_bytes) != 4:
            raise BackupArchiveCorrupt("truncated archive (header)")
        (chunk_size,) = struct.unpack(">I", size_bytes)
        header = magic + size_bytes
        index = 0
        saw_final = False
        with tmp.open("wb") as fout:
            while True:
                nonce = fin.read(NONCE_BYTES)
                if nonce == b"":
                    break
                if len(nonce) != NONCE_BYTES:
                    raise BackupArchiveCorrupt("truncated archive (nonce)")
                flag_bytes = fin.read(1)
                length_bytes = fin.read(4)
                if len(flag_bytes) != 1 or len(length_bytes) != 4:
                    raise BackupArchiveCorrupt("truncated archive (frame)")
                final = flag_bytes[0] == 1
                (ct_len,) = struct.unpack(">I", length_bytes)
                ct = fin.read(ct_len)
                if len(ct) != ct_len:
                    raise BackupArchiveCorrupt("truncated archive (ciphertext)")
                try:
                    pt = aes.decrypt(nonce, ct, _aad(header, index, final))
                except InvalidTag as exc:
                    raise BackupArchiveCorrupt("chunk failed authentication") from exc
                fout.write(pt)
                index += 1
                if final:
                    saw_final = True
                    if fin.read(1) != b"":
                        raise BackupArchiveCorrupt("trailing data after final chunk")
                    break
            fout.flush()
            os.fsync(fout.fileno())
    if not saw_final:
        raise BackupArchiveCorrupt("archive did not end with an authenticated final chunk (truncated)")
    os.replace(tmp, dst)
