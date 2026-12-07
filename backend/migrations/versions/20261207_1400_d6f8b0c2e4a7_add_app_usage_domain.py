"""add application_usage_events.domain (website domain in browsers)

Nullable: existing rows and non-browser applications have no domain. Only the bare host is stored
(see app/core/web_domain.py), never a full address.

Revision ID: d6f8b0c2e4a7
Revises: c5e7a9b1d3f6
Create Date: 2026-12-07 14:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "d6f8b0c2e4a7"
down_revision = "c5e7a9b1d3f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("application_usage_events", sa.Column("domain", sa.String(length=253), nullable=True))


def downgrade() -> None:
    op.drop_column("application_usage_events", "domain")
