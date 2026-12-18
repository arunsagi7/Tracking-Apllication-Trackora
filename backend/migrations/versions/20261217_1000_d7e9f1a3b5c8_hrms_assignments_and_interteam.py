"""HRMS task parity: per-person task assignments, inter-team workflows, the five HRMS review levels,
and HRMS-style pending department requests.

* task_assignments: one row per person on a multi-assignee task.
* inter_team_workflows + tasks.inter_team_*: ordered ITASK workflows whose steps are tasks.
* task_quality gains SATISFACTORY, BELOW_EXPECTATIONS, UNSATISFACTORY (old values are kept).
* A pending cross-department request now keeps its chosen assignee in tasks.assigned_to_employee_id and
  uses department_request_recipient_employee_id for the receiving team lead (as HRMS does). Existing
  pending rows stored the assignee in the recipient column; they are moved, and the recipient is left
  empty so the request is routed to the first checked-in team lead the next time it is listed.

Revision ID: d7e9f1a3b5c8
Revises: c3a5e7d9b1f4
Create Date: 2026-12-17 10:00:00
"""

from alembic import op
import sqlalchemy as sa


revision = "d7e9f1a3b5c8"
down_revision = "a3b4c5d6e7f8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        for value in ("SATISFACTORY", "BELOW_EXPECTATIONS", "UNSATISFACTORY"):
            op.execute(sa.text(f"ALTER TYPE task_quality ADD VALUE IF NOT EXISTS '{value}'"))

    op.create_table(
        "inter_team_workflows",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("workflow_code", sa.String(30), nullable=False),
        sa.Column("project_name", sa.String(255), nullable=False),
        sa.Column("department_id", sa.Uuid(), sa.ForeignKey("departments.id", ondelete="SET NULL"), nullable=True),
        sa.Column("department", sa.String(100), nullable=False, server_default=sa.text("''")),
        sa.Column("created_by_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("total_steps", sa.SmallInteger(), nullable=False),
        sa.Column("current_step", sa.SmallInteger(), nullable=False, server_default=sa.text("1")),
        sa.Column("status", sa.String(20), nullable=False, server_default=sa.text("'in_progress'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("organization_id", "workflow_code", name="uq_inter_team_workflows_org_code"),
    )
    op.create_index("ix_inter_team_workflows_org_status", "inter_team_workflows", ["organization_id", "status"])

    op.add_column("tasks", sa.Column("inter_team_workflow_id", sa.Uuid(), nullable=True))
    op.add_column("tasks", sa.Column("inter_team_sequence", sa.SmallInteger(), nullable=True))
    op.add_column("tasks", sa.Column("inter_team_is_active", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    op.create_foreign_key(
        "fk_tasks_inter_team_workflow", "tasks", "inter_team_workflows",
        ["inter_team_workflow_id"], ["id"], ondelete="CASCADE",
    )
    op.create_index("ix_tasks_inter_team_workflow", "tasks", ["inter_team_workflow_id", "inter_team_sequence"])

    task_status = sa.dialects.postgresql.ENUM(name="task_status", create_type=False)
    task_quality = sa.dialects.postgresql.ENUM(name="task_quality", create_type=False)
    op.create_table(
        "task_assignments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("task_id", sa.Uuid(), sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("allotted_time", sa.Numeric(8, 2), nullable=False, server_default=sa.text("0")),
        sa.Column("status", task_status, nullable=False, server_default=sa.text("'NOT_STARTED'")),
        sa.Column("total_time_taken", sa.Numeric(6, 2), nullable=False, server_default=sa.text("0")),
        sa.Column("task_sheet_link", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("employee_remarks", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("submitted_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("quality_of_task", task_quality, nullable=True),
        sa.Column("rating", sa.SmallInteger(), nullable=True),
        sa.Column("reviewer_remarks", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("reviewed_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column("reviewed_by_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("rework_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.ForeignKeyConstraint(
            ["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
            name="fk_task_assignments_employee_org",
        ),
        sa.UniqueConstraint("task_id", "employee_id", name="uq_task_assignments_task_employee"),
    )
    op.create_index("ix_task_assignments_org_employee", "task_assignments", ["organization_id", "employee_id"])
    op.create_index("ix_task_assignments_task", "task_assignments", ["task_id"])

    # Pending requests: the chosen assignee moves from the recipient column to the assignee column.
    op.execute(sa.text(
        "UPDATE tasks SET assigned_to_employee_id = department_request_recipient_employee_id, "
        "department_request_recipient_employee_id = NULL "
        "WHERE department_request_status = 'pending' AND assigned_to_employee_id IS NULL "
        "AND department_request_recipient_employee_id IS NOT NULL"
    ))


def downgrade() -> None:
    op.execute(sa.text(
        "UPDATE tasks SET department_request_recipient_employee_id = assigned_to_employee_id, "
        "assigned_to_employee_id = NULL WHERE department_request_status = 'pending'"
    ))
    op.drop_index("ix_task_assignments_task", table_name="task_assignments")
    op.drop_index("ix_task_assignments_org_employee", table_name="task_assignments")
    op.drop_table("task_assignments")
    op.drop_index("ix_tasks_inter_team_workflow", table_name="tasks")
    op.drop_constraint("fk_tasks_inter_team_workflow", "tasks", type_="foreignkey")
    op.drop_column("tasks", "inter_team_is_active")
    op.drop_column("tasks", "inter_team_sequence")
    op.drop_column("tasks", "inter_team_workflow_id")
    op.drop_index("ix_inter_team_workflows_org_status", table_name="inter_team_workflows")
    op.drop_table("inter_team_workflows")
    # Postgres cannot drop enum values; the extra task_quality values stay (unused) after a downgrade.
