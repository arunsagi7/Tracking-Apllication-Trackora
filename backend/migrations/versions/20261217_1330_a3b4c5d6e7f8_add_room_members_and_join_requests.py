"""add is_restricted to rooms plus room_allowed_members and room_join_requests

Supports assigned team members on scheduled/team meeting rooms and Ask-to-Join
permission requests routed to the room creator.

Revision ID: a3b4c5d6e7f8
Revises: f2b3c4d5e6f7
Create Date: 2026-12-17 13:30:00
"""

from alembic import op
import sqlalchemy as sa

revision = "a3b4c5d6e7f8"
down_revision = "f2b3c4d5e6f7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "rooms",
        sa.Column("is_restricted", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )

    op.create_table(
        "room_allowed_members",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("room_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["room_id"], ["rooms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("room_id", "user_id", name="uq_room_allowed_member"),
    )
    op.create_index("ix_room_allowed_members_organization_id", "room_allowed_members", ["organization_id"], unique=False)
    op.create_index("ix_room_allowed_members_room_id", "room_allowed_members", ["room_id"], unique=False)
    op.create_index("ix_room_allowed_members_user_id", "room_allowed_members", ["user_id"], unique=False)

    op.create_table(
        "room_join_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("room_id", sa.Uuid(), nullable=False),
        sa.Column("requester_user_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(length=20), server_default=sa.text("'PENDING'"), nullable=False),
        sa.Column("responded_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["room_id"], ["rooms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["requester_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["responded_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_room_join_requests_organization_id", "room_join_requests", ["organization_id"], unique=False)
    op.create_index("ix_room_join_requests_room_id", "room_join_requests", ["room_id"], unique=False)
    op.create_index("ix_room_join_requests_requester_user_id", "room_join_requests", ["requester_user_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_room_join_requests_requester_user_id", table_name="room_join_requests")
    op.drop_index("ix_room_join_requests_room_id", table_name="room_join_requests")
    op.drop_index("ix_room_join_requests_organization_id", table_name="room_join_requests")
    op.drop_table("room_join_requests")

    op.drop_index("ix_room_allowed_members_user_id", table_name="room_allowed_members")
    op.drop_index("ix_room_allowed_members_room_id", table_name="room_allowed_members")
    op.drop_index("ix_room_allowed_members_organization_id", table_name="room_allowed_members")
    op.drop_table("room_allowed_members")

    op.drop_column("rooms", "is_restricted")
