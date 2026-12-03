"""add virtual-office presence (Cosmos port Phase 3)

Revision ID: f1a3c5e7b9d4
Revises: e7b9c1d3f5a2
Create Date: 2026-12-02 12:30:00
"""

from alembic import op
import sqlalchemy as sa

revision = "f1a3c5e7b9d4"
down_revision = "e7b9c1d3f5a2"
branch_labels = None
depends_on = None

presence_status = sa.Enum("ONLINE", "BUSY", "IN_ROOM", "OFFLINE", name="presence_status", create_type=False)


def upgrade() -> None:
    presence_status.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "presence",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("status", presence_status, server_default="ONLINE", nullable=False),
        sa.Column("current_desk", sa.String(length=100), server_default="Reception Area", nullable=False),
        sa.Column("x", sa.Integer(), server_default=sa.text("270"), nullable=False),
        sa.Column("y", sa.Integer(), server_default=sa.text("725"), nullable=False),
        sa.Column("is_camera_on", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("is_muted", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_presence_organization"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE", name="fk_presence_user"),
        sa.UniqueConstraint("organization_id", "user_id", name="uq_presence_org_user"),
    )
    op.create_index("ix_presence_organization_id", "presence", ["organization_id"])


def downgrade() -> None:
    op.drop_index("ix_presence_organization_id", table_name="presence")
    op.drop_table("presence")
    presence_status.drop(op.get_bind(), checkfirst=True)
