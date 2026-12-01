"""add COMMENT task-activity action (HRMS port Phase B8)

Revision ID: b9d3e5f7a1c2
Revises: a8c2e4f6b9d1
Create Date: 2026-12-01 16:00:00
"""

from alembic import op

revision = "b9d3e5f7a1c2"
down_revision = "a8c2e4f6b9d1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE task_activity_action ADD VALUE IF NOT EXISTS 'COMMENT'")


def downgrade() -> None:
    # PostgreSQL cannot drop an individual enum value; the COMMENT value is left in place (harmless).
    pass
