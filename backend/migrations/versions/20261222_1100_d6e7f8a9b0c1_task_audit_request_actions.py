"""add task request and department approval audit actions

Revision ID: d6e7f8a9b0c1
Revises: c5d6e7f8a9b0
Create Date: 2026-12-22 11:00:00
"""

from alembic import op

revision = "d6e7f8a9b0c1"
down_revision = "c5d6e7f8a9b0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    values = (
        "REQUEST_SENT",
        "REQUEST_RESPONDED",
        "REQUEST_REWORK_REQUESTED",
        "REQUEST_ACCEPTED",
        "REQUEST_CLOSED",
        "DEPARTMENT_REQUEST_APPROVED",
        "DEPARTMENT_REQUEST_REJECTED",
        "DEPARTMENT_REQUEST_SENT",
    )
    with op.get_context().autocommit_block():
        for value in values:
            op.execute(f"ALTER TYPE task_activity_action ADD VALUE IF NOT EXISTS '{value}'")


def downgrade() -> None:
    # PostgreSQL enum values cannot be dropped safely; old rows keep their audit actions.
    pass
