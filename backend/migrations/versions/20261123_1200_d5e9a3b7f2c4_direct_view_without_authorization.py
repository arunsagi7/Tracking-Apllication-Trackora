"""Admin-direct live views no longer need an organization authorization (only a reason).

Revision ID: d5e9a3b7f2c4
Revises: c4d8f2a6e1b3
Create Date: 2026-11-23 12:00:00
"""

from alembic import op

revision = "d5e9a3b7f2c4"
down_revision = "c4d8f2a6e1b3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint(op.f("ck_screen_share_requests_direct_needs_authorization_and_reason"), "screen_share_requests", type_="check")
    op.create_check_constraint(op.f("ck_screen_share_requests_direct_needs_reason"), "screen_share_requests",
                               "mode <> 'DIRECT' OR reason IS NOT NULL")


def downgrade() -> None:
    op.drop_constraint(op.f("ck_screen_share_requests_direct_needs_reason"), "screen_share_requests", type_="check")
    op.create_check_constraint(op.f("ck_screen_share_requests_direct_needs_authorization_and_reason"), "screen_share_requests",
                               "mode <> 'DIRECT' OR (authorization_id IS NOT NULL AND reason IS NOT NULL)")
