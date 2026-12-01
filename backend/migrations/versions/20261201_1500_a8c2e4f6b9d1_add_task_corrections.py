"""add task_corrections + CORRECTION activity actions (HRMS port Phase B7)

Revision ID: a8c2e4f6b9d1
Revises: f7b2d4e6a8c1
Create Date: 2026-12-01 15:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "a8c2e4f6b9d1"
down_revision = "f7b2d4e6a8c1"
branch_labels = None
depends_on = None

correction_status = sa.Enum("PENDING", "APPROVED", "REJECTED", name="correction_status", create_type=False)


def upgrade() -> None:
    # Enum ADD VALUE must commit outside the migration's transaction, so use an autocommit block.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE task_activity_action ADD VALUE IF NOT EXISTS 'CORRECTION_REQUESTED'")
        op.execute("ALTER TYPE task_activity_action ADD VALUE IF NOT EXISTS 'CORRECTION_DECIDED'")

    correction_status.create(op.get_bind(), checkfirst=True)
    op.create_table(
        "task_corrections",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("session_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("requested_by_employee_id", sa.Uuid(), nullable=False),
        sa.Column("reason", sa.Text(), server_default="", nullable=False),
        sa.Column("original_end_time", sa.DateTime(timezone=True), nullable=True),
        sa.Column("requested_end_time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", correction_status, server_default="PENDING", nullable=False),
        sa.Column("admin_notes", sa.Text(), server_default="", nullable=False),
        sa.Column("decided_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_task_corrections_organization"),
        sa.ForeignKeyConstraint(["session_id"], ["timer_sessions.id"], ondelete="CASCADE", name="fk_task_corrections_session"),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="CASCADE", name="fk_task_corrections_task"),
        sa.ForeignKeyConstraint(
            ["requested_by_employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_task_corrections_employee_org",
        ),
        sa.ForeignKeyConstraint(["decided_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_task_corrections_decider"),
    )
    op.create_index("ix_task_corrections_org_status", "task_corrections", ["organization_id", "status"])
    op.create_index("ix_task_corrections_task", "task_corrections", ["task_id"])
    op.create_index("ix_task_corrections_session", "task_corrections", ["session_id"])


def downgrade() -> None:
    op.drop_index("ix_task_corrections_session", table_name="task_corrections")
    op.drop_index("ix_task_corrections_task", table_name="task_corrections")
    op.drop_index("ix_task_corrections_org_status", table_name="task_corrections")
    op.drop_table("task_corrections")
    correction_status.drop(op.get_bind(), checkfirst=True)
    # Note: PostgreSQL cannot drop individual enum values, so the two CORRECTION_* values
    # added to task_activity_action are left in place on downgrade (harmless).
