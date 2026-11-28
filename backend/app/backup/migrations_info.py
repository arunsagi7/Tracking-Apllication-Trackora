"""Discover the expected Alembic head revision and the set of known revisions from the migration
files, without importing Alembic or the application. Used by restore verification (F10) to tell an
older-but-compatible backup apart from an unknown/invalid schema state.
"""

from __future__ import annotations

import re
from pathlib import Path

# Accept both ``revision = "x"`` and the annotated ``revision: str = "x"`` forms Alembic emits.
_REV = re.compile(r"^revision\s*(?::[^=\n]+)?=\s*['\"]([^'\"]+)['\"]", re.MULTILINE)
_DOWN = re.compile(r"^down_revision\s*(?::[^=\n]+)?=\s*(.+)$", re.MULTILINE)


def _parse_down(raw: str) -> set[str]:
    """down_revision may be None, a string, or a tuple (merge). Return the set of parent revisions."""
    raw = raw.strip().rstrip(",")
    if raw.startswith("None"):
        return set()
    return set(re.findall(r"['\"]([^'\"]+)['\"]", raw))


def load_revisions(versions_dir: Path) -> dict[str, set[str]]:
    """Map revision -> set(down_revisions) for every migration file in ``versions_dir``."""
    revisions: dict[str, set[str]] = {}
    if not versions_dir.is_dir():
        return revisions
    for path in versions_dir.glob("*.py"):
        if path.name.startswith("__"):
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except OSError:
            continue
        m = _REV.search(text)
        if not m:
            continue
        down = _DOWN.search(text)
        revisions[m.group(1)] = _parse_down(down.group(1)) if down else set()
    return revisions


def discover_head(versions_dir: Path) -> str | None:
    """The head is the revision that no other revision lists as a parent. Returns None if the tree
    is empty or ambiguous (multiple heads)."""
    revisions = load_revisions(versions_dir)
    if not revisions:
        return None
    referenced: set[str] = set()
    for downs in revisions.values():
        referenced |= downs
    heads = [rev for rev in revisions if rev not in referenced]
    return heads[0] if len(heads) == 1 else None
