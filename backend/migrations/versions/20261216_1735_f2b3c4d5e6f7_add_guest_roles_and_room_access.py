"""add TEAM_LEAD and GUEST to user_role enum plus guest_access_grants and guest_room_access_requests

Supports Option A Guest access control (fixed room / Reception Area restriction with Admin/TL approval)
and Team Lead Virtual Office permissions (Cosmos port).

Revision ID: f2b3c4d5e6f7
Revises: e1a2b3c4d5e6
Create Date: 2026-12-16 17:35:00
"""

from alembic import op
import sqlalchemy as sa

revision = "f2b3c4d5e6f7"
down_revision = "e1a2b3c4d5e6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'TEAM_LEAD'")
        op.execute("ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'GUEST'")

    op.create_table(
        "guest_access_grants",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("guest_name", sa.String(length=120), nullable=True),
        sa.Column("access_mode", sa.String(length=30), server_default=sa.text("'specific_room'"), nullable=False),
        sa.Column("allowed_rooms", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id",], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "user_id", name="uq_guest_grant_org_user"),
    )
    op.create_index("ix_guest_access_grants_organization_id", "guest_access_grants", ["organization_id"], unique=False)
    op.create_index("ix_guest_access_grants_user_id", "guest_access_grants", ["user_id"], unique=False)

    op.create_table(
        "guest_room_access_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("guest_user_id", sa.Uuid(), nullable=False),
        sa.Column("guest_name", sa.String(length=120), nullable=False),
        sa.Column("requested_room", sa.String(length=100), nullable=False),
        sa.Column("requested_room_name", sa.String(length=150), nullable=False),
        sa.Column("status", sa.String(length=30), server_default=sa.text("'pending'"), nullable=False),
        sa.Column("responded_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["guest_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["responded_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_guest_room_access_requests_organization_id", "guest_room_access_requests", ["organization_id"], unique=False)
    op.create_index("ix_guest_room_access_requests_guest_user_id", "guest_room_access_requests", ["guest_user_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_guest_room_access_requests_guest_user_id", table_name="guest_room_access_requests")
    op.drop_index("ix_guest_room_access_requests_organization_id", table_name="guest_room_access_requests")
    op.drop_table("guest_room_access_requests")

    op.drop_index("ix_guest_access_grants_user_id", table_name="guest_access_grants")
    op.drop_index("ix_guest_access_grants_organization_id", table_name="guest_access_grants")
    op.drop_table("guest_access_grants")
