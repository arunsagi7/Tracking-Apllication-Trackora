"""Authenticated encryption (AES-256-GCM) for TOTP secrets at rest.

The 256-bit key comes from MFA_ENCRYPTION_KEY (Base64). Every encryption uses a fresh random
96-bit nonce, and the ciphertext is bound to the owning user via AAD, so a stored secret cannot be
moved to another user even if the row is copied. Nothing here logs keys or plaintext.
"""

import base64
import os
import uuid

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings

NONCE_BYTES = 12  # 96-bit nonce, as recommended for AES-GCM


class MfaEncryptionNotConfigured(RuntimeError):
    """MFA_ENCRYPTION_KEY is missing or invalid, so TOTP secrets cannot be encrypted/decrypted."""


class MfaSecretCorrupt(RuntimeError):
    """The stored secret failed authentication (wrong key, tampering, or wrong user)."""


def _key() -> bytes:
    settings = get_settings()
    if settings.MFA_ENCRYPTION_KEY is None:
        raise MfaEncryptionNotConfigured("MFA_ENCRYPTION_KEY is not set")
    raw = base64.b64decode(settings.MFA_ENCRYPTION_KEY.get_secret_value())
    if len(raw) != 32:
        raise MfaEncryptionNotConfigured("MFA_ENCRYPTION_KEY must decode to 32 bytes (256-bit)")
    return raw


def _aad(user_id: uuid.UUID) -> bytes:
    return str(user_id).encode("utf-8")


def encrypt_secret(plaintext: str, user_id: uuid.UUID) -> str:
    """Encrypt a TOTP secret for one user. Returns Base64(nonce || ciphertext+tag)."""
    nonce = os.urandom(NONCE_BYTES)
    ciphertext = AESGCM(_key()).encrypt(nonce, plaintext.encode("utf-8"), _aad(user_id))
    return base64.b64encode(nonce + ciphertext).decode("ascii")


def decrypt_secret(blob: str, user_id: uuid.UUID) -> str:
    """Decrypt and authenticate a stored TOTP secret for one user."""
    raw = base64.b64decode(blob)
    nonce, ciphertext = raw[:NONCE_BYTES], raw[NONCE_BYTES:]
    try:
        return AESGCM(_key()).decrypt(nonce, ciphertext, _aad(user_id)).decode("utf-8")
    except InvalidTag as exc:
        raise MfaSecretCorrupt("Stored MFA secret failed authentication") from exc
