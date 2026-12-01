import uuid
from datetime import date, datetime, time
from typing import Annotated

from pydantic import Field

from app.models.leave_request import LeaveStatus, LeaveType
from app.schemas.common import InputModel, ORMModel


class LeaveRequestCreate(InputModel):
    request_type: LeaveType
    subject: Annotated[str, Field(min_length=1, max_length=200)]
    reason: Annotated[str, Field(max_length=5000)] = ""
    start_date: date | None = None
    end_date: date | None = None
    start_time: time | None = None
    end_time: time | None = None


class LeaveDecision(InputModel):
    status: LeaveStatus
    decision_note: Annotated[str, Field(max_length=2000)] = ""


class LeaveRequestResponse(ORMModel):
    id: uuid.UUID
    employee_id: uuid.UUID
    employee_name: str
    employee_code: str
    request_type: LeaveType
    subject: str
    reason: str
    start_date: date | None
    end_date: date | None
    start_time: time | None
    end_time: time | None
    status: LeaveStatus
    decision_note: str
    decided_by_user_id: uuid.UUID | None
    decided_at: datetime | None
    created_at: datetime
