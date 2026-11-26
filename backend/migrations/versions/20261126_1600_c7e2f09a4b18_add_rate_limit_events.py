"""rate limiting: DB-backed sliding-window counters (rate_limit_events)

Revision ID: c7e2f09a4b18
Revises: f1a2b3c4d5e6
Create Date: 2026-11-26 16:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "c7e2f09a4b18"
down_revision = "f1a2b3c4d5e6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "rate_limit_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("bucket", sa.String(length=40), nullable=False),
        sa.Column("subject", sa.String(length=128), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.create_index(
        "ix_rate_limit_bucket_subject_time", "rate_limit_events", ["bucket", "subject", "created_at"]
    )
    op.create_index("ix_rate_limit_created_at", "rate_limit_events", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_rate_limit_created_at", table_name="rate_limit_events")
    op.drop_index("ix_rate_limit_bucket_subject_time", table_name="rate_limit_events")
    op.drop_table("rate_limit_events")
