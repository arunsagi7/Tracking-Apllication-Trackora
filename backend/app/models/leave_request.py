import uuid
from datetime import date, datetime, time
from enum import StrEnum

from sqlalchemy import (
    Date, DateTime, Enum, ForeignKey, ForeignKeyConstraint, Index, String, Text, Time, Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin


class LeaveType(StrEnum):
    LEAVE = "LEAVE"
    PERMISSION = "PERMISSION"


class LeaveStatus(StrEnum):
    PENDING = "PENDING"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"


class LeaveRequest(TimestampMixin, Base):
    """An employee's leave or permission request, decided by a manager/admin of the SAME organization.

    Org-scoped like every other business record: the composite foreign key makes the database reject a
    request whose employee belongs to a different organization.
    """

    __tablename__ = "leave_requests"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_leave_requests_employee_org",
        ),
        Index("ix_leave_requests_org_status", "organization_id", "status"),
        Index("ix_leave_requests_org_employee", "organization_id", "employee_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    request_type: Mapped[LeaveType] = mapped_column(Enum(LeaveType, name="leave_type"))
    subject: Mapped[str] = mapped_column(String(200))
    reason: Mapped[str] = mapped_column(Text, default="", server_default="")
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)
    status: Mapped[LeaveStatus] = mapped_column(
        Enum(LeaveStatus, name="leave_status"), default=LeaveStatus.PENDING, server_default="PENDING"
    )
    decision_note: Mapped[str] = mapped_column(Text, default="", server_default="")
    decided_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
