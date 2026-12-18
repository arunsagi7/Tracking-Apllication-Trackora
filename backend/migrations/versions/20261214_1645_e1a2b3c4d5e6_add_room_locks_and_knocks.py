"""add room_locks, room_knock_requests, and presence cabin-entry/heartbeat columns

Supports Virtual Office Lock & Knock ownership tracking and automatic transfer when the
current lock owner exits, disconnects, or stops sending office heartbeats.

Revision ID: e1a2b3c4d5e6
Revises: d6f8b0c2e4a7
Create Date: 2026-12-14 16:45:00
"""

from alembic import op
import sqlalchemy as sa

revision = "e1a2b3c4d5e6"
down_revision = "f5c7b9e1a3d6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("presence", sa.Column("desk_entered_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("presence", sa.Column("office_heartbeat_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "room_locks",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("room_name", sa.String(length=100), nullable=False),
        sa.Column("is_locked", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("locked_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["locked_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "room_name", name="uq_room_locks_org_room"),
    )
    op.create_index("ix_room_locks_organization_id", "room_locks", ["organization_id"], unique=False)

    op.create_table(
        "room_knock_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("room_name", sa.String(length=100), nullable=False),
        sa.Column("requester_user_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(length=20), server_default=sa.text("'PENDING'"), nullable=False),
        sa.Column("responded_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["requester_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["responded_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_room_knock_requests_organization_id", "room_knock_requests", ["organization_id"], unique=False)
    op.create_index("ix_room_knock_requests_room_name", "room_knock_requests", ["room_name"], unique=False)
    op.create_index(
        "ix_room_knock_requests_requester_user_id", "room_knock_requests", ["requester_user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_room_knock_requests_requester_user_id", table_name="room_knock_requests")
    op.drop_index("ix_room_knock_requests_room_name", table_name="room_knock_requests")
    op.drop_index("ix_room_knock_requests_organization_id", table_name="room_knock_requests")
    op.drop_table("room_knock_requests")

    op.drop_index("ix_room_locks_organization_id", table_name="room_locks")
    op.drop_table("room_locks")

    op.drop_column("presence", "office_heartbeat_at")
    op.drop_column("presence", "desk_entered_at")
