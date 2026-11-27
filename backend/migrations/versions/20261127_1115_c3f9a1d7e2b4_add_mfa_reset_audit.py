"""mfa enforcement: persistent mfa_reset_audit_events

Revision ID: c3f9a1d7e2b4
Revises: d4a7f1b9e3c8
Create Date: 2026-11-27 11:15:00
"""

from alembic import op
import sqlalchemy as sa

revision = "c3f9a1d7e2b4"
down_revision = "d4a7f1b9e3c8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mfa_reset_audit_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("actor_user_id", sa.Uuid(), nullable=True),   # None = CLI break-glass / system
        sa.Column("target_user_id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("reason", sa.String(length=500), nullable=False),
        sa.Column("outcome", sa.String(length=16), nullable=False),
        sa.Column("detail", sa.String(length=120), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_mfa_reset_audit_org_time", "mfa_reset_audit_events", ["organization_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_mfa_reset_audit_org_time", table_name="mfa_reset_audit_events")
    op.drop_table("mfa_reset_audit_events")
