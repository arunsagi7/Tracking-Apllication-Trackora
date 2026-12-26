import uuid
from typing import Any

from sqlalchemy import ForeignKeyConstraint, JSON, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import TimestampMixin


class EmployeeCtc(TimestampMixin, Base):
    """Saved employee offer inputs and the calculation snapshot used to produce their CTC."""

    __tablename__ = "employee_ctc"
    __table_args__ = (
        ForeignKeyConstraint(
            ["employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            ondelete="CASCADE",
            name="fk_employee_ctc_employee_org",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    employee_id: Mapped[uuid.UUID] = mapped_column(Uuid, unique=True, nullable=False)
    organization_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    inputs: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    calculation: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
