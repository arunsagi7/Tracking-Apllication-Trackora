"""F5: cross-platform exclusive run lock."""

import pytest

from app.backup.locking import BackupLock, BackupLockHeld


def test_second_acquire_is_refused_while_held(tmp_path):
    lock_path = tmp_path / ".backup.lock"
    a = BackupLock(lock_path).acquire()
    try:
        with pytest.raises(BackupLockHeld):
            BackupLock(lock_path).acquire()
    finally:
        a.release()


def test_lock_is_reusable_after_release(tmp_path):
    lock_path = tmp_path / ".backup.lock"
    with BackupLock(lock_path):
        pass
    # released -> can be taken again
    with BackupLock(lock_path):
        pass


def test_context_manager_releases_on_exception(tmp_path):
    lock_path = tmp_path / ".backup.lock"
    with pytest.raises(ValueError):
        with BackupLock(lock_path):
            raise ValueError("boom")
    # lock must now be free
    with BackupLock(lock_path):
        pass


def test_lock_file_is_reused_not_deleted(tmp_path):
    lock_path = tmp_path / ".backup.lock"
    with BackupLock(lock_path):
        pass
    assert lock_path.exists(), "lock file persists (stale-safe); the OS lock is what's released"
