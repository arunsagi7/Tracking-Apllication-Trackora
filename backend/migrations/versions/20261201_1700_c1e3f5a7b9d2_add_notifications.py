"""add notifications (HRMS port Phase B10)

Revision ID: c1e3f5a7b9d2
Revises: b9d3e5f7a1c2
Create Date: 2026-12-01 17:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "c1e3f5a7b9d2"
down_revision = "b9d3e5f7a1c2"
branch_labels = None
depends_on = None

event_type = sa.Enum(
    "TASK_ASSIGNED", "TASK_SUBMITTED", "TASK_REWORK", "TASK_APPROVED",
    "CORRECTION_REQUESTED", "CORRECTION_DECIDED", "COMMENT", "GENERAL",
    name="notification_event_type", create_type=False,
)


def upgrade() -> None:
    event_type.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "notifications",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("recipient_user_id", sa.Uuid(), nullable=False),
        sa.Column("sender_name", sa.String(length=150), server_default="", nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("message", sa.Text(), server_default="", nullable=False),
        sa.Column("event_type", event_type, server_default="GENERAL", nullable=False),
        sa.Column("action_url", sa.String(length=255), server_default="", nullable=False),
        sa.Column("is_read", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_notifications_organization"),
        sa.ForeignKeyConstraint(["recipient_user_id"], ["users.id"], ondelete="CASCADE", name="fk_notifications_recipient"),
    )
    op.create_index("ix_notifications_recipient", "notifications", ["organization_id", "recipient_user_id", "is_read", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_notifications_recipient", table_name="notifications")
    op.drop_table("notifications")
    event_type.drop(op.get_bind(), checkfirst=True)
