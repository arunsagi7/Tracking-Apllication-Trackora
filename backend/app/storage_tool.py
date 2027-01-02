"""Object-storage helper, run on the server (it never prints a secret):

    python -m app.storage_tool gen-key   a new SCREENSHOT_ENCRYPTION_KEY
    python -m app.storage_tool check     write, read back and delete one small test file
    python -m app.storage_tool purge     delete every screenshot and recording past its retention period (for a daily cron job)
"""

import base64
import os
import sys
import uuid


def main(argv: list[str]) -> int:
    command = argv[0] if len(argv) == 1 else ""
    if command == "gen-key":
        print(base64.b64encode(os.urandom(32)).decode())
        return 0
    if command not in ("check", "purge"):
        print(__doc__)
        return 2

    from app.integrations import storage

    if command == "check":
        key, data = f"connection-check/{uuid.uuid4()}.bin", os.urandom(1024)
        try:
            storage.put(key, data)
            ok = storage.get(key) == data
            storage.delete(key)
        except storage.StorageError as exc:
            print(f"FAILED: {exc.message}")
            return 1
        print("OK: wrote, read back and deleted an encrypted test file." if ok else "FAILED: the file came back changed.")
        return 0 if ok else 1

    from app.database.session import SessionLocal
    from app.services.screenshot_service import purge_expired

    total = 0
    with SessionLocal() as db:
        while removed := purge_expired(db, 500):
            total += removed
    print(f"Deleted {total} expired screenshot(s).")

    from app.services.recording_service import purge_expired as purge_recordings

    total = 0
    with SessionLocal() as db:
        while removed := purge_recordings(db, 500):
            total += removed
    print(f"Deleted {total} expired recording(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
