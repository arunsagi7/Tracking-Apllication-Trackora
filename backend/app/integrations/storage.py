"""Private object storage for screenshots (any S3-compatible service, for example MEGA S4).

Every object is encrypted here with AES-256-GCM before it is uploaded, so the storage provider never holds a readable
picture. The object's own key is the associated data: an encrypted file copied over another one fails to open.
The browser and the desktop app never talk to the storage and never see its credentials.
"""

import base64
import logging
import os
from functools import lru_cache
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings
from app.core.exceptions import AppError

log = logging.getLogger("trackora.storage")
_NONCE_BYTES = 12


class StorageError(AppError):
    status_code = 503
    code = "storage_unavailable"


def _cipher() -> AESGCM:
    key = get_settings().SCREENSHOT_ENCRYPTION_KEY
    if key is None:
        raise StorageError("Screenshot storage is not configured on this server")
    return AESGCM(base64.b64decode(key.get_secret_value()))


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
    _call("put_object", Key=object_key, Body=encrypt(data, object_key), ContentType="application/octet-stream")


def get(object_key: str) -> bytes:
    from botocore.exceptions import BotoCoreError

    try:
        blob = _call("get_object", Key=object_key)["Body"].read()
    except BotoCoreError as exc:  # the connection broke while the body was being read
        raise StorageError("The screenshot could not be downloaded") from exc
    return decrypt(blob, object_key)


def delete(object_key: str) -> None:
    """Deleting something that is already gone is not an error (S3 behaviour)."""
    _call("delete_object", Key=object_key)
