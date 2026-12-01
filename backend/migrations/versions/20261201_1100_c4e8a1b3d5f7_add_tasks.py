"""add tasks (core task + lifecycle, HRMS port Phase B1)

Revision ID: c4e8a1b3d5f7
Revises: b2d7f3a9c1e5
Create Date: 2026-12-01 11:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "c4e8a1b3d5f7"
down_revision = "b2d7f3a9c1e5"
branch_labels = None
depends_on = None

# Defined once; task_status is referenced by two columns, so the types are created explicitly
# below (create_type=False) to avoid a duplicate CREATE TYPE.
task_priority = sa.Enum("LOW", "MEDIUM", "HIGH", name="task_priority", create_type=False)
task_status = sa.Enum(
    "NOT_STARTED", "IN_PROGRESS", "PAUSED", "SUBMITTED", "REWORK_NEEDED",
    "RESUBMITTED", "COMPLETED", "ON_HOLD", "CANCELLED", name="task_status", create_type=False,
)
task_quality = sa.Enum(
    "EXCELLENT", "GOOD", "NEEDS_IMPROVEMENT", "REWORK_NEEDED", "REJECTED",
    name="task_quality", create_type=False,
)


def upgrade() -> None:
    bind = op.get_bind()
    task_priority.create(bind, checkfirst=True)
    task_status.create(bind, checkfirst=True)
    task_quality.create(bind, checkfirst=True)

    op.create_table(
        "tasks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("task_code", sa.String(length=30), nullable=False),
        sa.Column("sub_task_code", sa.String(length=40), nullable=True),
        sa.Column("department_id", sa.Uuid(), nullable=True),
        sa.Column("project_name", sa.String(length=255), server_default="", nullable=False),
        sa.Column("task_name", sa.String(length=255), nullable=False),
        sa.Column("task_details", sa.Text(), server_default="", nullable=False),
        sa.Column("assigned_to_employee_id", sa.Uuid(), nullable=False),
        sa.Column("assigned_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("priority", task_priority, server_default="MEDIUM", nullable=False),
        sa.Column("start_date", sa.Date(), nullable=True),
        sa.Column("assigned_date", sa.Date(), nullable=True),
        sa.Column("due_date", sa.Date(), nullable=True),
        sa.Column("due_time", sa.Time(), nullable=True),
        sa.Column("allotted_time", sa.Numeric(precision=8, scale=2), nullable=True),
        sa.Column("status", task_status, server_default="NOT_STARTED", nullable=False),
        sa.Column("status_before_hold", task_status, nullable=True),
        sa.Column("total_time_taken", sa.Numeric(precision=6, scale=2), server_default="0", nullable=False),
        sa.Column("remaining_or_over_time", sa.Numeric(precision=6, scale=2), server_default="0", nullable=False),
        sa.Column("task_sheet_link", sa.Text(), server_default="", nullable=False),
        sa.Column("employee_remarks", sa.Text(), server_default="", nullable=False),
        sa.Column("submitted_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("quality_of_task", task_quality, nullable=True),
        sa.Column("rating", sa.SmallInteger(), nullable=True),
        sa.Column("admin_remarks", sa.Text(), server_default="", nullable=False),
        sa.Column("reviewed_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reviewed_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("rework_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("cancel_reason", sa.Text(), server_default="", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_tasks_organization"),
        sa.ForeignKeyConstraint(
            ["assigned_to_employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_tasks_assignee_org",
        ),
        sa.ForeignKeyConstraint(["assigned_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_tasks_assigned_by"),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_tasks_created_by"),
        sa.ForeignKeyConstraint(["reviewed_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_tasks_reviewed_by"),
        sa.UniqueConstraint("organization_id", "task_code", name="uq_tasks_org_code"),
    )
    op.create_index("ix_tasks_org_status", "tasks", ["organization_id", "status"])
    op.create_index("ix_tasks_org_assignee", "tasks", ["organization_id", "assigned_to_employee_id"])
    op.create_index("ix_tasks_org_department", "tasks", ["organization_id", "department_id"])


def downgrade() -> None:
    op.drop_index("ix_tasks_org_department", table_name="tasks")
    op.drop_index("ix_tasks_org_assignee", table_name="tasks")
    op.drop_index("ix_tasks_org_status", table_name="tasks")
    op.drop_table("tasks")
    sa.Enum(name="task_quality").drop(op.get_bind(), checkfirst=True)
    sa.Enum(name="task_status").drop(op.get_bind(), checkfirst=True)
    sa.Enum(name="task_priority").drop(op.get_bind(), checkfirst=True)
