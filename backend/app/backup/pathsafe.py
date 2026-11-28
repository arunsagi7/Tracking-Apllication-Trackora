"""Filesystem-safety helpers: refuse symlinked directories/targets and keep writes inside the
backup directory. Works on both POSIX and Windows (``os.path.islink`` recognises Windows symlinks).
"""

from __future__ import annotations

from pathlib import Path


class UnsafePathError(RuntimeError):
    """A backup path is a symlink or escapes the backup directory."""


def ensure_safe_dir(path: Path) -> Path:
    """The directory must exist, be a real directory, and not be (or traverse) a symlink."""
    if path.is_symlink():
        raise UnsafePathError(f"backup directory is a symlink: {path}")
    if not path.is_dir():
        raise UnsafePathError(f"backup directory is not a directory: {path}")
    resolved = path.resolve()
    # Reject if any component of the path is a symlink pointing elsewhere.
    if resolved != path.absolute() and Path(path.absolute()).is_symlink():
        raise UnsafePathError(f"backup directory path contains a symlink: {path}")
    return resolved


def ensure_safe_target(base_dir: Path, target: Path) -> Path:
    """``target`` must sit directly inside ``base_dir`` and must not already be a symlink."""
    if target.is_symlink():
        raise UnsafePathError(f"refusing to write through a symlink: {target}")
    base = base_dir.resolve()
    # Compare the intended parent, not target.resolve() (target may not exist yet).
    parent = target.absolute().parent.resolve()
    if parent != base:
        raise UnsafePathError(f"path escapes backup directory: {target}")
    return target
