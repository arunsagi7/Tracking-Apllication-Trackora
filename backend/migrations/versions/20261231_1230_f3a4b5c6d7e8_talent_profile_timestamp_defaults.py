"""Add timestamp defaults for talent profiles."""

from alembic import op
import sqlalchemy as sa

revision = "f3a4b5c6d7e8"
down_revision = "e2f3a4b5c6d7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("talent_profiles", "created_at", server_default=sa.func.now(), existing_type=sa.DateTime(timezone=True), nullable=False)
    op.alter_column("talent_profiles", "updated_at", server_default=sa.func.now(), existing_type=sa.DateTime(timezone=True), nullable=False)


def downgrade() -> None:
    op.alter_column("talent_profiles", "updated_at", server_default=None, existing_type=sa.DateTime(timezone=True), nullable=False)
    op.alter_column("talent_profiles", "created_at", server_default=None, existing_type=sa.DateTime(timezone=True), nullable=False)
