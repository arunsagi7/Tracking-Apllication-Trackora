"""Private object storage for screenshots (any S3-compatible service, for example MEGA S4).

Every object is encrypted here with AES-256-GCM before it is uploaded, so the storage provider never holds a readable
picture. The object's own key is the associated data: an encrypted file copied over another one fails to open.
The browser and the desktop app never talk to the storage and never see its credentials.
"""

import base64
import logging
import os
import secrets
from functools import lru_cache
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import get_settings
from app.core.exceptions import AppError

log = logging.getLogger("trackora.storage")
_NONCE_BYTES = 12


class StorageError(AppError):
    status_code = 503
    code = "storage_unavailable"


def _cipher() -> AESGCM:
    return AESGCM(_master_key())


def _master_key() -> bytes:
    settings = get_settings()
    key = settings.SCREENSHOT_ENCRYPTION_KEY
    if key is not None:
        return base64.b64decode(key.get_secret_value())
    if settings.ENVIRONMENT not in ("development", "testing") or settings.storage_configured:
        raise StorageError("Encrypted object storage is not configured on this server")

    # Local development fallback. The key lives beside the encrypted files so it persists across reloads.
    root = settings.LOCAL_OBJECT_STORAGE_DIR
    root.mkdir(parents=True, exist_ok=True)
    key_path = root / ".encryption.key"
    try:
        key_bytes = key_path.read_bytes()
    except FileNotFoundError:
        key_bytes = secrets.token_bytes(32)
        try:
            with key_path.open("xb") as key_file:
                key_file.write(key_bytes)
        except FileExistsError:  # another local worker created the key concurrently
            key_bytes = key_path.read_bytes()
    if len(key_bytes) != 32:
        raise StorageError("Local object storage key is invalid; restore its 32-byte key or remove local development objects")
    return key_bytes


def _local_object_path(object_key: str) -> Path:
    root = get_settings().LOCAL_OBJECT_STORAGE_DIR.resolve()
    target = (root / object_key).resolve()
    if target == root or root not in target.parents:
        raise StorageError("Invalid local object key")
    return target


def _use_local_storage() -> bool:
    settings = get_settings()
    return settings.ENVIRONMENT in ("development", "testing") and not settings.storage_configured


def encrypt(data: bytes, object_key: str) -> bytes:
    nonce = os.urandom(_NONCE_BYTES)
    return nonce + _cipher().encrypt(nonce, data, object_key.encode())


def decrypt(blob: bytes, object_key: str) -> bytes:
    try:
        return _cipher().decrypt(blob[:_NONCE_BYTES], blob[_NONCE_BYTES:], object_key.encode())
    except InvalidTag as exc:
        raise StorageError("This screenshot could not be opened (it was changed, or the encryption key is different)") from exc


@lru_cache
def _client() -> Any:
    import boto3  # imported on first use: servers without screenshots never load it
    from botocore.config import Config

    s = get_settings()
    if not s.storage_configured:
        raise StorageError("Screenshot storage is not configured on this server")
    return boto3.client(
        "s3", endpoint_url=s.S3_ENDPOINT_URL, region_name=s.S3_REGION, aws_access_key_id=s.S3_ACCESS_KEY_ID,
        aws_secret_access_key=s.S3_SECRET_ACCESS_KEY.get_secret_value(),  # type: ignore[union-attr]
        config=Config(
            signature_version="s3v4", connect_timeout=5, read_timeout=20, retries={"max_attempts": 2},
            s3={"addressing_style": "path"},
            # S3-compatible services often reject the newer checksum headers; the encryption already detects changes.
            request_checksum_calculation="when_required", response_checksum_validation="when_required",
        ),
    )


def _call(action: str, **kwargs: Any) -> Any:
    from botocore.exceptions import BotoCoreError, ClientError

    try:
        return getattr(_client(), action)(Bucket=get_settings().S3_SCREENSHOT_BUCKET, **kwargs)
    except (BotoCoreError, ClientError) as exc:
        code = exc.response.get("Error", {}).get("Code") if isinstance(exc, ClientError) else type(exc).__name__
        log.warning("Object storage %s failed: %s", action, code)
        raise StorageError(f"The screenshot storage did not accept the request ({code})") from exc


def put(object_key: str, data: bytes) -> None:
    if _use_local_storage():
        target = _local_object_path(object_key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(encrypt(data, object_key))
        return
    _call("put_object", Key=object_key, Body=encrypt(data, object_key), ContentType="application/octet-stream")


def get(object_key: str) -> bytes:
    if _use_local_storage():
        try:
            blob = _local_object_path(object_key).read_bytes()
        except FileNotFoundError as exc:
            raise StorageError("The stored employee document was not found") from exc
        return decrypt(blob, object_key)
    from botocore.exceptions import BotoCoreError

    try:
        blob = _call("get_object", Key=object_key)["Body"].read()
    except BotoCoreError as exc:  # the connection broke while the body was being read
        raise StorageError("The screenshot could not be downloaded") from exc
    return decrypt(blob, object_key)


def delete(object_key: str) -> None:
    """Deleting something that is already gone is not an error (S3 behaviour)."""
    if _use_local_storage():
        _local_object_path(object_key).unlink(missing_ok=True)
        return
    _call("delete_object", Key=object_key)


# ---- recordings: encrypted on the employee's computer and uploaded straight to the storage --------------------
#
# Video is far too large to pass through this server for every employee. The desktop app gets a key that opens ONE
# object and a short-lived address that accepts ONE upload; it never sees the master key or the storage credentials.

def object_secret(object_key: str) -> bytes:
    """The 256-bit key of one recording, derived from the master key. It opens that recording and nothing else."""
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None,
                info=b"trackora-recording:" + object_key.encode()).derive(_master_key())


def presigned_put(object_key: str, seconds: int) -> str | None:
    """An address that accepts one upload of this object. None = local development storage (send it to the API)."""
    if _use_local_storage():
        return None
    return _client().generate_presigned_url(
        "put_object", Params={"Bucket": get_settings().S3_SCREENSHOT_BUCKET, "Key": object_key}, ExpiresIn=seconds)


def put_encrypted(object_key: str, blob: bytes) -> None:
    """Local development only: store an already encrypted recording."""
    if not _use_local_storage():
        raise StorageError("Recordings are uploaded directly to the storage on this server")
    target = _local_object_path(object_key)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(blob)


def size(object_key: str) -> int | None:
    """Stored bytes, or None when the object does not exist."""
    if _use_local_storage():
        path = _local_object_path(object_key)
        return path.stat().st_size if path.is_file() else None
    from botocore.exceptions import BotoCoreError, ClientError

    try:
        head = _client().head_object(Bucket=get_settings().S3_SCREENSHOT_BUCKET, Key=object_key)
    except ClientError as exc:
        if exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode") == 404:
            return None
        raise StorageError("The storage did not answer the size request") from exc
    except BotoCoreError as exc:
        raise StorageError("The storage could not be reached") from exc
    return int(head["ContentLength"])


def get_recording(object_key: str) -> bytes:
    if _use_local_storage():
        try:
            blob = _local_object_path(object_key).read_bytes()
        except FileNotFoundError as exc:
            raise StorageError("The stored recording was not found") from exc
    else:
        from botocore.exceptions import BotoCoreError

        try:
            blob = _call("get_object", Key=object_key)["Body"].read()
        except BotoCoreError as exc:
            raise StorageError("The recording could not be downloaded") from exc
    try:
        return AESGCM(object_secret(object_key)).decrypt(blob[:_NONCE_BYTES], blob[_NONCE_BYTES:], object_key.encode())
    except (InvalidTag, ValueError) as exc:
        raise StorageError("This recording could not be opened (it was changed, or the encryption key is different)") from exc
