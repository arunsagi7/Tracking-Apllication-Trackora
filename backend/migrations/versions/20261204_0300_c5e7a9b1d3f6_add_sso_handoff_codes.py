"""add sso handoff codes (desktop -> web single sign-on)

Revision ID: c5e7a9b1d3f6
Revises: b3d5f7a9c1e2
Create Date: 2026-12-04 03:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "c5e7a9b1d3f6"
down_revision = "b3d5f7a9c1e2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "sso_handoff_codes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE", name="fk_sso_handoff_codes_user"),
        sa.UniqueConstraint("code_hash", name="uq_sso_handoff_codes_code_hash"),
    )
    op.create_index("ix_sso_handoff_codes_user_id", "sso_handoff_codes", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_sso_handoff_codes_user_id", table_name="sso_handoff_codes")
    op.drop_table("sso_handoff_codes")
