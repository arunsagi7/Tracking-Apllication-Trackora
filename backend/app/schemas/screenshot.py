import uuid
from datetime import datetime
from typing import Annotated

from pydantic import Field

from app.schemas.common import InputModel, ORMModel

MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024


class ScreenshotSettings(ORMModel):
    enabled: bool
    interval_minutes: int
    retention_days: int


class ScreenshotStatus(ORMModel):
    """The server's answer to the desktop app: may a screenshot be taken now?"""

    allowed: bool
    reason: str
    interval_minutes: int
    next_in_seconds: int


class ScreenshotUpload(InputModel):
    """Only the picture is sent: the employee, session and time come from the server."""

    jpeg_base64: Annotated[str, Field(min_length=1, max_length=MAX_SCREENSHOT_BYTES * 4 // 3 + 8)]


class ScreenshotResponse(ORMModel):
    id: uuid.UUID
    employee_id: uuid.UUID
    employee_name: str
    employee_code: str
    captured_at: datetime
    size_bytes: int
