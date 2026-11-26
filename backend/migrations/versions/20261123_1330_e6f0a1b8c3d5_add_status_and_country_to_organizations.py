"""add status and country to organizations

Revision ID: e6f0a1b8c3d5
Revises: d5e9a3b7f2c4
Create Date: 2026-11-23 13:30:00
"""

from alembic import op
import sqlalchemy as sa

revision = "e6f0a1b8c3d5"
down_revision = "d5e9a3b7f2c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("status", sa.String(length=32), server_default="ACTIVE", nullable=False))
    op.add_column("organizations", sa.Column("country", sa.String(length=100), nullable=True))


def downgrade() -> None:
    op.drop_column("organizations", "country")
    op.drop_column("organizations", "status")
