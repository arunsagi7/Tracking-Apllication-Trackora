"""add work-session heartbeat and auto-close flag (automatic offline clock-out)

Revision ID: f5c7b9e1a3d6
Revises: e4b6c8d0f2a5
Create Date: 2026-12-17 15:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "f5c7b9e1a3d6"
down_revision = "e4b6c8d0f2a5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("work_sessions", sa.Column("last_heartbeat_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("work_sessions", sa.Column("auto_closed", sa.Boolean(), nullable=False, server_default=sa.text("false")))


def downgrade() -> None:
    op.drop_column("work_sessions", "auto_closed")
    op.drop_column("work_sessions", "last_heartbeat_at")
