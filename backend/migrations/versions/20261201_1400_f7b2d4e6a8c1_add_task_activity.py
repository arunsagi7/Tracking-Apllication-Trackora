"""add task_activity_logs (audit trail, HRMS port Phase B5)

Revision ID: f7b2d4e6a8c1
Revises: e6a1c3d5f7b9
Create Date: 2026-12-01 14:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "f7b2d4e6a8c1"
down_revision = "e6a1c3d5f7b9"
branch_labels = None
depends_on = None

task_activity_action = sa.Enum(
    "CREATED", "ASSIGNED", "EDITED", "STARTED", "PAUSED", "RESUMED", "SUBMITTED",
    "APPROVED", "REWORK_REQUESTED", "HOLD", "RELEASED_HOLD", "CANCELLED",
    "ATTACHMENT_ADDED", "ATTACHMENT_REMOVED", name="task_activity_action", create_type=False,
)
# task_status already exists (created in B1); reference it without re-creating.
task_status = sa.Enum(name="task_status", create_type=False)


def upgrade() -> None:
    task_activity_action.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "task_activity_logs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), nullable=True),
        sa.Column("action", task_activity_action, nullable=False),
        sa.Column("from_status", task_status, nullable=True),
        sa.Column("to_status", task_status, nullable=True),
        sa.Column("note", sa.Text(), server_default="", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_task_activity_logs_organization"),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="CASCADE", name="fk_task_activity_logs_task"),
        sa.ForeignKeyConstraint(["actor_user_id"], ["users.id"], ondelete="SET NULL", name="fk_task_activity_logs_actor"),
    )
    op.create_index("ix_task_activity_logs_task", "task_activity_logs", ["task_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_task_activity_logs_task", table_name="task_activity_logs")
    op.drop_table("task_activity_logs")
    sa.Enum(name="task_activity_action").drop(op.get_bind(), checkfirst=True)
