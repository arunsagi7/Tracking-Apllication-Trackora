"""add virtual-office chat messages (Cosmos port Phase 2)

Revision ID: e7b9c1d3f5a2
Revises: d4f6a8c2e1b7
Create Date: 2026-12-02 12:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "e7b9c1d3f5a2"
down_revision = "d4f6a8c2e1b7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "chat_messages",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("sender_user_id", sa.Uuid(), nullable=False),
        sa.Column("room_id", sa.Uuid(), nullable=True),
        sa.Column("recipient_user_id", sa.Uuid(), nullable=True),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("is_direct", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_chat_messages_organization"),
        sa.ForeignKeyConstraint(["sender_user_id"], ["users.id"], ondelete="CASCADE", name="fk_chat_messages_sender"),
        sa.ForeignKeyConstraint(["room_id"], ["rooms.id"], ondelete="CASCADE", name="fk_chat_messages_room"),
        sa.ForeignKeyConstraint(["recipient_user_id"], ["users.id"], ondelete="CASCADE", name="fk_chat_messages_recipient"),
    )
    op.create_index("ix_chat_messages_organization_id", "chat_messages", ["organization_id"])
    op.create_index("ix_chat_messages_room", "chat_messages", ["organization_id", "room_id", "created_at"])
    op.create_index("ix_chat_messages_direct", "chat_messages",
                    ["organization_id", "sender_user_id", "recipient_user_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_chat_messages_direct", table_name="chat_messages")
    op.drop_index("ix_chat_messages_room", table_name="chat_messages")
    op.drop_index("ix_chat_messages_organization_id", table_name="chat_messages")
    op.drop_table("chat_messages")
