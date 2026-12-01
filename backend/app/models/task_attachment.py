import uuid

from sqlalchemy import Boolean, ForeignKey, Index, Integer, LargeBinary, String, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.models.mixins import CreatedAtMixin


class TaskAttachment(CreatedAtMixin, Base):
    """A file attached to a task, stored as bytes in Postgres (Trackora keeps binaries in the DB).

    `data` is deferred so listing attachments never loads the file bodies; it is read only on download.
    """

    __tablename__ = "task_attachments"
    __table_args__ = (Index("ix_task_attachments_task", "task_id"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organizations.id"))
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"))
    filename: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(100), default="application/octet-stream")
    size_bytes: Mapped[int] = mapped_column(Integer)
    data: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    uploaded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    is_creation_attachment: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
