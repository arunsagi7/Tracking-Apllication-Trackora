"""add auto_clock_in_enabled to organization_attendance_settings

Revision ID: a9c1e4f7b2d6
Revises: c3f9a1d7e2b4
Create Date: 2026-11-30 11:30:00
"""

from alembic import op
import sqlalchemy as sa

revision = "a9c1e4f7b2d6"
down_revision = "c3f9a1d7e2b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Org-wide automatic clock-in, ADMIN-controlled. Off by default so behaviour is unchanged until
    # an organization opts in. At most one settings row per organization, so the backfill is trivial.
    op.add_column(
        "organization_attendance_settings",
        sa.Column(
            "auto_clock_in_enabled",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("organization_attendance_settings", "auto_clock_in_enabled")
