"""email verification: users.email_verified_at + single-use email_verification_tokens

Existing users are backfilled as verified (email_verified_at = created_at) so that enabling
REQUIRE_EMAIL_VERIFICATION never locks out accounts that predate this feature.

Revision ID: b8d3e5a1c6f2
Revises: a1f4c8d2e9b7
Create Date: 2026-11-26 19:30:00
"""

from alembic import op
import sqlalchemy as sa

revision = "b8d3e5a1c6f2"
down_revision = "a1f4c8d2e9b7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True))
    # Backfill: every pre-existing user is treated as already verified (uses their created_at, else now()).
    op.execute("UPDATE users SET email_verified_at = COALESCE(created_at, now()) WHERE email_verified_at IS NULL")

    op.create_table(
        "email_verification_tokens",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("token_hash", name="uq_email_verification_token_hash"),
    )
    op.create_index("ix_email_verification_user", "email_verification_tokens", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_email_verification_user", table_name="email_verification_tokens")
    op.drop_table("email_verification_tokens")
    op.drop_column("users", "email_verified_at")
