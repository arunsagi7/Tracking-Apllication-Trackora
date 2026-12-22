"""add CONSULTANT to user_role

Revision ID: e7f8a9b0c1d2
Revises: d6e7f8a9b0c1
Create Date: 2026-12-22 12:00:00
"""

from alembic import op

revision = "e7f8a9b0c1d2"
down_revision = "d6e7f8a9b0c1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'CONSULTANT'")


def downgrade() -> None:
    # PostgreSQL enum values cannot be removed safely; keep the value on downgrade.
    pass
