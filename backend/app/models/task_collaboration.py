"""Project catalog and cross-department task requests (HRMS task-module port)."""

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    DateTime,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin, TimestampMixin


class TaskProjectMode(StrEnum):
    NORMAL = "NORMAL"
    RECURRING = "RECURRING"


class TaskRequestStatus(StrEnum):
    PENDING = "PENDING"
    ACCEPTED = "ACCEPTED"
    REJECTED = "REJECTED"


class TaskRequestAttachmentKind(StrEnum):
    REQUEST = "REQUEST"
    REWORK = "REWORK"
    RESPONSE = "RESPONSE"


class TaskProject(TimestampMixin, Base):
    """Organization-scoped project catalog, optionally tied to a department and task mode."""

    __tablename__ = "tasks_taskproject"
    __table_args__ = (
        Index(
            "uq_tasks_taskproject_org_project_mode_department",
            "organization_id", "project_name", "mode", "department_id", unique=True,
            postgresql_where=text("department_id IS NOT NULL"),
        ),
        Index(
            "uq_tasks_taskproject_org_project_mode_no_department",
            "organization_id", "project_name", "mode", unique=True,
            postgresql_where=text("department_id IS NULL"),
        ),
        ForeignKeyConstraint(
            ["department_id", "organization_id"],
            ["departments.id", "departments.organization_id"],
            name="fk_tasks_taskproject_department_org",
        ),
        Index("ix_tasks_taskproject_org_mode", "organization_id", "mode"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    project_name: Mapped[str] = mapped_column(String(255))
    department_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    mode: Mapped[TaskProjectMode] = mapped_column(
        Enum(TaskProjectMode, name="task_project_mode"),
        default=TaskProjectMode.NORMAL,
        server_default=text("'NORMAL'"),
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )


class TaskRequest(TimestampMixin, Base):
    """A task-linked request sent to another user or department."""

    __tablename__ = "tasks_taskrequest"
    __table_args__ = (
        ForeignKeyConstraint(
            ["recipient_department_id", "organization_id"],
            ["departments.id", "departments.organization_id"],
            name="fk_tasks_taskrequest_recipient_department_org",
        ),
        Index("ix_tasks_taskrequest_org_status", "organization_id", "decision_status"),
        Index("ix_tasks_taskrequest_task", "task_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    recipient_department_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    recipient_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    recipient_employee_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("employees.id", ondelete="SET NULL"))
    decision_status: Mapped[TaskRequestStatus] = mapped_column(
        Enum(TaskRequestStatus, name="task_request_status"),
        default=TaskRequestStatus.PENDING,
        server_default=text("'PENDING'"),
    )
    rejection_reason: Mapped[str] = mapped_column(Text, default="", server_default=text("''"))
    decided_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    content: Mapped[str] = mapped_column(Text)
    # Retained metadata fields match the HRMS request row; actual uploaded bytes
    # are stored in the normalized request-attachment table below.
    attachment: Mapped[str] = mapped_column(String(1024), default="", server_default=text("''"))
    attachment_name: Mapped[str] = mapped_column(String(255), default="", server_default=text("''"))
    attachment_size: Mapped[int | None] = mapped_column(Integer)
    response_content: Mapped[str] = mapped_column(Text, default="", server_default=text("''"))
    response_attachment: Mapped[str] = mapped_column(String(1024), default="", server_default=text("''"))
    response_attachment_name: Mapped[str] = mapped_column(String(255), default="", server_default=text("''"))
    response_attachment_size: Mapped[int | None] = mapped_column(Integer)
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class TaskRequestRound(CreatedAtMixin, Base):
    """Preserves each rework cycle and the corresponding recipient response."""

    __tablename__ = "tasks_taskrequestround"
    __table_args__ = (
        UniqueConstraint("task_request_id", "round_number", name="uq_tasks_taskrequestround_request_round"),
        Index("ix_tasks_taskrequestround_request", "task_request_id", "round_number"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    task_request_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks_taskrequest.id", ondelete="CASCADE"))
    round_number: Mapped[int] = mapped_column(Integer)
    rework_content: Mapped[str] = mapped_column(Text)
    response_content: Mapped[str] = mapped_column(Text, default="", server_default=text("''"))
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class TaskRequestAttachment(CreatedAtMixin, Base):
    """Uploaded file belonging to a request, a rework round, or a response."""

    __tablename__ = "tasks_taskrequestattachment"
    __table_args__ = (
        Index("ix_tasks_taskrequestattachment_request", "task_request_id", "kind"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    task_request_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks_taskrequest.id", ondelete="CASCADE"))
    round_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("tasks_taskrequestround.id", ondelete="CASCADE")
    )
    kind: Mapped[TaskRequestAttachmentKind] = mapped_column(
        Enum(TaskRequestAttachmentKind, name="task_request_attachment_kind"),
        default=TaskRequestAttachmentKind.REQUEST,
        server_default=text("'REQUEST'"),
    )
    filename: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(100), default="application/octet-stream")
    size_bytes: Mapped[int] = mapped_column(Integer)
    data: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    uploaded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
