"""add ACCOUNTANT to user_role

Revision ID: a1b2c3d4e5f6
Revises: c8e1f3a5b7d9
Create Date: 2026-12-24 09:00:00
"""

from alembic import op

revision = "a1b2c3d4e5f6"
down_revision = "c8e1f3a5b7d9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'ACCOUNTANT'")


def downgrade() -> None:
    # PostgreSQL enum values cannot be removed safely; keep the value on downgrade.
    pass
