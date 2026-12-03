"""add rooms.scheduled_at (Cosmos port: scheduled meetings)

Revision ID: a2c4e6f8b1d3
Revises: f1a3c5e7b9d4
Create Date: 2026-12-02 13:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "a2c4e6f8b1d3"
down_revision = "f1a3c5e7b9d4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("rooms", sa.Column("scheduled_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("rooms", "scheduled_at")
