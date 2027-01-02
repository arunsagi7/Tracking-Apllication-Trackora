"""Allow public applicants to create profiles without a Trackora user account."""

from alembic import op
import sqlalchemy as sa

revision = "c6d7e8f9a0b1"
down_revision = "b5c6d7e8f9a0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column(
        "talent_profiles",
        "created_by_user_id",
        existing_type=sa.Uuid(),
        nullable=True,
    )


def downgrade() -> None:
    op.alter_column(
        "talent_profiles",
        "created_by_user_id",
        existing_type=sa.Uuid(),
        nullable=False,
    )
