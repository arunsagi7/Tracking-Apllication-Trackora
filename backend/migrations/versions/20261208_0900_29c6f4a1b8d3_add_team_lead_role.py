"""add TEAM_LEAD to user_role

Revision ID: 29c6f4a1b8d3
Revises: d6f8b0c2e4a7
Create Date: 2026-12-08 09:00:00
"""

from alembic import op


revision = "29c6f4a1b8d3"
down_revision = "d6f8b0c2e4a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'TEAM_LEAD'")


def downgrade() -> None:
    # PostgreSQL enum values cannot be removed safely; keep the value on downgrade.
    pass
