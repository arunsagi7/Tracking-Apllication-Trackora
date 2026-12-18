"""add screenshots and the log of who opened them (the pictures are in object storage)

Revision ID: e4b6c8d0f2a5
Revises: c3a5e7d9b1f4
Create Date: 2026-12-17 12:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "e4b6c8d0f2a5"
down_revision = "d7e9f1a3b5c8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "screenshots",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("work_session_id", sa.Uuid(), nullable=False),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("object_key", sa.String(length=255), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("policy_version", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
                                name="fk_screenshot_employee_org"),
        sa.ForeignKeyConstraint(["work_session_id"], ["work_sessions.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("object_key"),
    )
    op.create_index("ix_screenshot_org_captured", "screenshots", ["organization_id", "captured_at"])
    op.create_index("ix_screenshot_employee_captured", "screenshots", ["employee_id", "captured_at"])
    op.create_index("ix_screenshot_captured", "screenshots", ["captured_at"])
    op.create_table(
        "screenshot_access_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("screenshot_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), nullable=True),
        sa.Column("action", sa.String(length=16), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["actor_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_screenshot_access_org_time", "screenshot_access_events", ["organization_id", "occurred_at"])


def downgrade() -> None:
    op.drop_table("screenshot_access_events")
    op.drop_table("screenshots")
