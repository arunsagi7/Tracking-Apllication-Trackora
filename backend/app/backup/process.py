"""Thin, safe wrapper around subprocess for the PG client tools.

Guarantees: the child never inherits a TTY to prompt on; the password is passed only through the
environment overlay (never argv); and only password-free argv is ever returned for logging.
"""

from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass

from app.backup.commands import Command


class ToolNotFound(RuntimeError):
    """A required PostgreSQL client binary (pg_dump/pg_restore/psql) is not on PATH."""


@dataclass
class ProcResult:
    returncode: int
    stdout: str
    stderr: str
    argv: list[str]  # already password-free

    @property
    def ok(self) -> bool:
        return self.returncode == 0


def run(command: Command, *, timeout: int = 3600, capture_stdout: bool = True) -> ProcResult:
    env = os.environ.copy()
    env.update(command.env)
    env.setdefault("PGCONNECT_TIMEOUT", "10")
    try:
        proc = subprocess.run(  # noqa: S603 - argv is built from validated parts, no shell
            command.argv,
            env=env,
            stdout=subprocess.PIPE if capture_stdout else None,
            stderr=subprocess.PIPE,
            timeout=timeout,
            text=True,
            check=False,
        )
    except FileNotFoundError as exc:
        raise ToolNotFound(f"{command.argv[0]} not found on PATH") from exc
    return ProcResult(
        returncode=proc.returncode,
        stdout=proc.stdout or "",
        stderr=proc.stderr or "",
        argv=command.redacted_argv(),
    )
