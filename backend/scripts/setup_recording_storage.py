"""Connect Trackora to the recording storage (MEGA S4), test it for real, and copy the Railway variables.

Easiest from the project folder:  powershell -ExecutionPolicy Bypass -File scripts\\setup-recording-storage.ps1

The keys you paste are hidden, never printed and never saved to a file. When every check passes, the variables are put on
the clipboard: paste them in Railway > backend service > Variables > Raw Editor, BELOW the lines that are already there.
Nothing is recorded yet: recording starts only when RECORDING_ORG_SLUGS is set.
"""

import argparse
import base64
import getpass
import os
import subprocess
import sys
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def hidden(label: str) -> str:
    while True:
        value = getpass.getpass(f"{label} (hidden, press Enter when pasted): ").strip()
        if value:
            return value
        print("  Nothing was pasted. Try again.")


def encryption_key() -> tuple[str, bool]:
    while True:
        value = getpass.getpass("SCREENSHOT_ENCRYPTION_KEY that Railway already has (hidden; press Enter if there is none): ").strip()
        if not value:
            return base64.b64encode(os.urandom(32)).decode(), True
        try:
            if len(base64.b64decode(value, validate=True)) == 32:
                return value, False
        except ValueError:
            pass
        print("  That is not a valid key. Copy the whole value from Railway.")


def check_upload() -> None:
    """The same path a recording takes: encrypt, upload to a one-time address, measure, download, decrypt, delete."""
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    from app.integrations import storage

    key, data, nonce = f"connection-check/{uuid.uuid4()}.bin", os.urandom(4096), os.urandom(12)
    blob = nonce + AESGCM(storage.object_secret(key)).encrypt(nonce, data, key.encode())
    request = urllib.request.Request(storage.presigned_put(key, 300), data=blob, method="PUT",
                                     headers={"Content-Type": "application/octet-stream"})
    with urllib.request.urlopen(request, timeout=30):  # noqa: S310 - address made from the endpoint entered here
        pass
    print("  Upload to a one-time address: OK")
    try:
        if storage.size(key) != len(blob) or storage.get_recording(key) != data:
            raise RuntimeError("the file came back changed")
        print("  Download and decrypt: OK")
    finally:
        storage.delete(key)
    if storage.size(key) is not None:
        raise RuntimeError("the test file could not be deleted")
    print("  Delete: OK")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--endpoint", default="https://s3.ap-tokyo-1.megas4.com")
    parser.add_argument("--region", default="ap-tokyo-1")
    parser.add_argument("--bucket", default="trackora-screenshots")
    parser.add_argument("--retention-days", default="14")
    parser.add_argument("--max-storage-gb", default="2600")
    args = parser.parse_args()

    print(f"Storage: {args.endpoint}, bucket '{args.bucket}'\n")
    values = {"S3_ENDPOINT_URL": args.endpoint, "S3_REGION": args.region, "S3_SCREENSHOT_BUCKET": args.bucket,
              "S3_ACCESS_KEY_ID": hidden("MEGA access key"), "S3_SECRET_ACCESS_KEY": hidden("MEGA secret key")}
    values["SCREENSHOT_ENCRYPTION_KEY"], is_new = encryption_key()
    values["RECORDING_RETENTION_DAYS"] = args.retention_days
    values["RECORDING_MAX_STORAGE_GB"] = args.max_storage_gb

    os.environ.update(values)
    # Only the storage is used here; these required settings are throwaway values for this one check.
    os.environ.update(ENVIRONMENT="development", SECRET_KEY="storage-check", JWT_SECRET_KEY=uuid.uuid4().hex * 2, JWT_ALGORITHM="HS256",
                      DATABASE_URL="postgresql+psycopg://unused:unused@localhost/unused", RECORDING_ORG_SLUGS="", SCREENSHOT_ORG_SLUGS="")
    print("\nTesting the storage...")
    try:
        check_upload()
    except Exception as exc:  # noqa: BLE001 - one clear line; never echo an address (it contains a signature)
        reason = f"HTTP {exc.code}" if hasattr(exc, "code") and isinstance(exc.code, int) else getattr(exc, "message", None) or type(exc).__name__
        print(f"\nFAILED: {reason}\nCheck the access key, the secret key and the bucket name, then run this again. Nothing was saved.")
        return 1

    block = "\n".join(f"{k}={v}" for k, v in values.items()) + "\n"
    try:
        subprocess.run(["clip"], input=block.encode("ascii"), check=True)
    except (OSError, subprocess.CalledProcessError):
        print("\nThe storage works, but the clipboard is not available. Run this on Windows.")
        return 1
    print("\nALL OK. The Railway variables are on the clipboard.")
    print("  1. Railway > backend service > Variables > Raw Editor: paste BELOW the existing lines (do not replace them), then save.")
    if is_new:
        print("  2. IMPORTANT: a new SCREENSHOT_ENCRYPTION_KEY was made. Save a copy in your password manager;\n"
              "     without it every stored recording is unreadable.")
    input("\nPress Enter when it is pasted; the clipboard is then cleared.")
    subprocess.run(["clip"], input=b" ", check=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
