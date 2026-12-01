"""add timer_sessions + task_pause_logs (HRMS port Phase B2)

Revision ID: d5f9b2c4e6a8
Revises: c4e8a1b3d5f7
Create Date: 2026-12-01 12:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "d5f9b2c4e6a8"
down_revision = "c4e8a1b3d5f7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "timer_sessions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("start_time", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("end_time", sa.DateTime(timezone=True), nullable=True),
        sa.Column("duration_seconds", sa.Integer(), nullable=True),
        sa.Column("is_rework_session", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_timer_sessions_organization"),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="CASCADE", name="fk_timer_sessions_task"),
        sa.ForeignKeyConstraint(
            ["employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_timer_sessions_employee_org",
        ),
    )
    op.create_index("ix_timer_sessions_task", "timer_sessions", ["task_id"])
    op.create_index("ix_timer_sessions_active", "timer_sessions", ["organization_id", "employee_id", "end_time"])

    op.create_table(
        "task_pause_logs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column(
            "pause_type",
            sa.Enum("BREAK", "ANOTHER_REASON", name="task_pause_type"),
            server_default="BREAK",
            nullable=False,
        ),
        sa.Column("break_option", sa.String(length=50), server_default="", nullable=False),
        sa.Column("break_duration_minutes", sa.Integer(), nullable=True),
        sa.Column("reason", sa.Text(), server_default="", nullable=False),
        sa.Column("start_time", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("end_time", sa.DateTime(timezone=True), nullable=True),
        sa.Column("duration_seconds", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_task_pause_logs_organization"),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="CASCADE", name="fk_task_pause_logs_task"),
        sa.ForeignKeyConstraint(
            ["employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_task_pause_logs_employee_org",
        ),
    )
    op.create_index("ix_task_pause_logs_task", "task_pause_logs", ["task_id", "end_time"])


def downgrade() -> None:
    op.drop_index("ix_task_pause_logs_task", table_name="task_pause_logs")
    op.drop_table("task_pause_logs")
    op.drop_index("ix_timer_sessions_active", table_name="timer_sessions")
    op.drop_index("ix_timer_sessions_task", table_name="timer_sessions")
    op.drop_table("timer_sessions")
    sa.Enum(name="task_pause_type").drop(op.get_bind(), checkfirst=True)
