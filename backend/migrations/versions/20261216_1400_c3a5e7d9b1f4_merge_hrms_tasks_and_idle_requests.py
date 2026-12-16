"""merge the HRMS task migrations with idle_time_requests

Both chains start from d6f8b0c2e4a7. This joins them so there is a single head again; it changes no tables.

Revision ID: c3a5e7d9b1f4
Revises: e8a0c2d4f6b9, b9c3d6e1a2f4
Create Date: 2026-12-16 14:00:00
"""

revision = "c3a5e7d9b1f4"
down_revision = ("e8a0c2d4f6b9", "b9c3d6e1a2f4")
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
