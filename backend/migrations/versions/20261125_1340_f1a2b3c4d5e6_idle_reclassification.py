"""idle reclassification: an employee may mark their own idle time as work (append-only audit)

Revision ID: f1a2b3c4d5e6
Revises: e6f0a1b8c3d5
Create Date: 2026-11-25 13:40:00
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "f1a2b3c4d5e6"
down_revision = "e6f0a1b8c3d5"
branch_labels = None
depends_on = None

# The activity_state enum already exists (used by activity_state_events.state); reuse it, don't recreate.
activity_state = postgresql.ENUM("ACTIVE", "IDLE", name="activity_state", create_type=False)


def upgrade() -> None:
    op.add_column("activity_state_events", sa.Column("reclassified_to", activity_state, nullable=True))
    op.add_column("activity_state_events", sa.Column("reclassified_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "activity_reclassification_events",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("state_event_id", sa.Uuid(), nullable=False),
        sa.Column("from_state", activity_state, nullable=False),
        sa.Column("to_state", activity_state, nullable=False),
        sa.Column("reason", sa.String(length=200), nullable=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_activity_reclass_employee_org",
        ),
        sa.ForeignKeyConstraint(
            ["state_event_id"], ["activity_state_events.id"], name="fk_activity_reclass_state_event",
        ),
    )
    op.create_index("ix_activity_reclass_org_time", "activity_reclassification_events", ["organization_id", "occurred_at"])


def downgrade() -> None:
    op.drop_index("ix_activity_reclass_org_time", table_name="activity_reclassification_events")
    op.drop_table("activity_reclassification_events")
    op.drop_column("activity_state_events", "reclassified_at")
    op.drop_column("activity_state_events", "reclassified_to")
