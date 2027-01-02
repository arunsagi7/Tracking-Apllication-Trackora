"""Add private bearer tokens for public job applications."""

from alembic import op
import sqlalchemy as sa

revision = "b5c6d7e8f9a0"
down_revision = "a4b5c6d7e8f9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("talent_profiles", sa.Column("public_token_hash", sa.String(length=64), nullable=True))
    op.create_index("uq_talent_profiles_public_token_hash", "talent_profiles", ["public_token_hash"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_talent_profiles_public_token_hash", table_name="talent_profiles")
    op.drop_column("talent_profiles", "public_token_hash")
