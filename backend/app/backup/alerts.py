"""Failure logging and alert hooks. Alerts are best-effort and never carry secrets."""

from __future__ import annotations

import logging
import shlex
import subprocess

logger = logging.getLogger("trackora.backup")


def notify_failure(message: str, alert_command: str | None) -> None:
    """Log a failure and, if configured, invoke an external alert command.

    ``message`` is expected to be short and secret-free (callers build it that way). The alert
    command receives the message as a single argument; it is split with shlex and run WITHOUT a
    shell, so no injection via the message is possible.
    """
    logger.error("backup failure: %s", message)
    if not alert_command:
        return
    try:
        argv = shlex.split(alert_command) + [message]
        subprocess.run(argv, check=False, timeout=30)  # noqa: S603 - no shell, fixed timeout
    except Exception as exc:  # noqa: BLE001 - an alerting failure must not mask the real error
        logger.error("alert command failed: %s", exc)


def configure_file_logging(log_file) -> None:
    """Attach a file handler to the backup logger if a log file is configured."""
    if log_file is None:
        return
    log_file.parent.mkdir(parents=True, exist_ok=True)
    handler = logging.FileHandler(log_file)
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
