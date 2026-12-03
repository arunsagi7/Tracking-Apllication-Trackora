"""add virtual-office rooms (Cosmos port Phase 1)

Revision ID: d4f6a8c2e1b7
Revises: c1e3f5a7b9d2
Create Date: 2026-12-02 11:30:00
"""

from alembic import op
import sqlalchemy as sa

revision = "d4f6a8c2e1b7"
down_revision = "c1e3f5a7b9d2"
branch_labels = None
depends_on = None

room_type = sa.Enum("PERMANENT", "TEMPORARY", name="room_type", create_type=False)


def upgrade() -> None:
    room_type.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "rooms",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=150), nullable=False),
        sa.Column("type", room_type, server_default="TEMPORARY", nullable=False),
        sa.Column("capacity", sa.Integer(), server_default=sa.text("20"), nullable=False),
        sa.Column("description", sa.Text(), server_default="", nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_rooms_organization"),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_rooms_created_by"),
    )
    op.create_index("ix_rooms_organization_id", "rooms", ["organization_id"])


def downgrade() -> None:
    op.drop_index("ix_rooms_organization_id", table_name="rooms")
    op.drop_table("rooms")
    room_type.drop(op.get_bind(), checkfirst=True)
