"""add idle_time_requests (employee asks to count idle time as work; admin approves or rejects)

Revision ID: e8a0c2d4f6b9
Revises: d6f8b0c2e4a7
Create Date: 2026-12-08 15:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "e8a0c2d4f6b9"
down_revision = "d6f8b0c2e4a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    status = sa.Enum("PENDING", "APPROVED", "REJECTED", name="idle_request_status")
    op.create_table(
        "idle_time_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("state_event_id", sa.Uuid(), nullable=False),
        sa.Column("reason", sa.String(length=500), nullable=False),
        sa.Column("status", status, nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("decided_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("admin_note", sa.String(length=500), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["decided_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
                                name="fk_idle_request_employee_org"),
        sa.ForeignKeyConstraint(["state_event_id"], ["activity_state_events.id"], name="fk_idle_request_state_event",
                                ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("state_event_id", name="uq_idle_request_state_event"),
    )
    op.create_index("ix_idle_request_org_status", "idle_time_requests", ["organization_id", "status", "requested_at"])
    op.create_index("ix_idle_request_employee", "idle_time_requests", ["organization_id", "employee_id", "requested_at"])


def downgrade() -> None:
    op.drop_index("ix_idle_request_employee", table_name="idle_time_requests")
    op.drop_index("ix_idle_request_org_status", table_name="idle_time_requests")
    op.drop_table("idle_time_requests")
    sa.Enum(name="idle_request_status").drop(op.get_bind(), checkfirst=True)
