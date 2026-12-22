"""One company work schedule per organization (HRMS ``WorkScheduleSettings``).

It drives task capacity, the work timeline and KPI targets. Attendance rules stay in the organization's
attendance settings. No row means the HRMS defaults in ``app/services/task_work_schedule.py`` apply.
"""

import uuid
from datetime import time
from decimal import Decimal

from sqlalchemy import JSON, ForeignKey, Numeric, Time
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin


class TaskWorkSchedule(TimestampMixin, Base):
    __tablename__ = "task_work_schedules"

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True
    )
    daily_target_hours: Mapped[Decimal] = mapped_column(Numeric(4, 2))
    shift_start: Mapped[time] = mapped_column(Time)
    shift_end: Mapped[time] = mapped_column(Time)
    working_days: Mapped[list[int]] = mapped_column(JSON)
    breaks: Mapped[list[dict]] = mapped_column(JSON)
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
