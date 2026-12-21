"""add read_at to chat_messages

Supports 1:1 Direct Message read receipts (Sent single-tick vs Seen double-tick)
and unread message counts in Virtual Office Office Messages.

Revision ID: b4c5d6e7f8a9
Revises: a3b4c5d6e7f8
Create Date: 2026-12-21 12:45:00
"""

from alembic import op
import sqlalchemy as sa

revision = "b4c5d6e7f8a9"
down_revision = "a3b4c5d6e7f8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("chat_messages", sa.Column("read_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index(
        "ix_chat_messages_direct_unread",
        "chat_messages",
        ["organization_id", "recipient_user_id", "sender_user_id", "is_direct", "read_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_chat_messages_direct_unread", table_name="chat_messages")
    op.drop_column("chat_messages", "read_at")
