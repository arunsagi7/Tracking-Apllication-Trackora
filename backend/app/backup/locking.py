"""Cross-platform exclusive run lock, so overlapping backup/prune runs cannot collide.

POSIX uses ``fcntl.flock`` and Windows uses ``msvcrt.locking``; both are released automatically by
the OS when the holding process exits, so a crash leaves no poisoned lock - the lock FILE may
remain, but it carries no lock and is reused. Acquisition is non-blocking: if another run holds the
lock, ``BackupLockHeld`` is raised rather than queueing.
"""

from __future__ import annotations

import os
from pathlib import Path

try:  # POSIX
    import fcntl
    _HAVE_FCNTL = True
except ImportError:  # Windows
    _HAVE_FCNTL = False
    import msvcrt


class BackupLockHeld(RuntimeError):
    """Another backup/prune run already holds the lock."""


class BackupLock:
    """A non-reentrant, process-exclusive lock backed by a file in the backup directory."""

    def __init__(self, lock_path: Path) -> None:
        self.lock_path = lock_path
        self._fd: int | None = None

    def acquire(self) -> "BackupLock":
        self.lock_path.parent.mkdir(parents=True, exist_ok=True)
        # Open (not truncate) so a stale file is reused without destroying anything.
        fd = os.open(self.lock_path, os.O_RDWR | os.O_CREAT, 0o600)
        try:
            if _HAVE_FCNTL:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            else:  # pragma: no cover - exercised on Windows only
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            os.close(fd)
            raise BackupLockHeld(f"another backup run holds {self.lock_path.name}") from exc
        # Record our PID for human diagnosis (not used for locking correctness).
        try:
            os.ftruncate(fd, 0)
            os.write(fd, f"{os.getpid()}\n".encode())
        except OSError:
            pass
        self._fd = fd
        return self

    def release(self) -> None:
        if self._fd is None:
            return
        try:
            if _HAVE_FCNTL:
                fcntl.flock(self._fd, fcntl.LOCK_UN)
            else:  # pragma: no cover
                try:
                    os.lseek(self._fd, 0, os.SEEK_SET)
                    msvcrt.locking(self._fd, msvcrt.LK_UNLCK, 1)
                except OSError:
                    pass
        finally:
            os.close(self._fd)
            self._fd = None

    def __enter__(self) -> "BackupLock":
        return self.acquire()

    def __exit__(self, *exc) -> None:
        self.release()
