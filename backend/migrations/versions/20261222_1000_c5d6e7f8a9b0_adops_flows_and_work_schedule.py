"""adops flows, organisation-wide IT-n numbering and task work schedules (HRMS 21 Dec 2026)

* adops_flows + inter_team_workflows.adops_*: several inter-team projects run in parallel and unlock one
  final task when all of them are approved.
* inter_team_counters: the last IT-n number issued per organization. Existing inter-team steps were
  numbered per workflow (IT-1, IT-2, ... in each one); they are renumbered in creation order so every
  step has its own number.
* task_work_schedules: the daily target, shift, working days and breaks behind task capacity and KPI.

Revision ID: c5d6e7f8a9b0
Revises: b4c5d6e7f8a9
Create Date: 2026-12-22 10:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "c5d6e7f8a9b0"
down_revision = "b4c5d6e7f8a9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "adops_flows",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("flow_code", sa.String(30), nullable=False),
        sa.Column("department_id", sa.Uuid(), sa.ForeignKey("departments.id", ondelete="SET NULL"), nullable=True),
        sa.Column("department", sa.String(100), nullable=False, server_default=sa.text("''")),
        sa.Column("created_by_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("status", sa.String(20), nullable=False, server_default=sa.text("'in_progress'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.UniqueConstraint("organization_id", "flow_code", name="uq_adops_flows_org_code"),
    )
    op.add_column("inter_team_workflows", sa.Column("adops_flow_id", sa.Uuid(), nullable=True))
    op.add_column("inter_team_workflows", sa.Column("adops_project_order", sa.SmallInteger(), nullable=True))
    op.add_column("inter_team_workflows",
                  sa.Column("is_adops_final", sa.Boolean(), nullable=False, server_default=sa.text("false")))
    op.create_foreign_key("fk_inter_team_workflows_adops_flow", "inter_team_workflows", "adops_flows",
                          ["adops_flow_id"], ["id"], ondelete="CASCADE")
    op.create_index("ix_inter_team_workflows_adops_flow", "inter_team_workflows",
                    ["adops_flow_id", "adops_project_order"])

    op.create_table(
        "inter_team_counters",
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("last_number", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )
    op.execute(sa.text("""
        UPDATE tasks SET sub_task_code = 'IT-' || numbered.n
        FROM (
            SELECT t.id, row_number() OVER (
                PARTITION BY t.organization_id ORDER BY w.created_at, w.id, t.inter_team_sequence, t.id) AS n
            FROM tasks t JOIN inter_team_workflows w ON w.id = t.inter_team_workflow_id
        ) AS numbered
        WHERE tasks.id = numbered.id
    """))
    op.execute(sa.text("""
        INSERT INTO inter_team_counters (organization_id, last_number)
        SELECT organization_id, count(*) FROM tasks WHERE inter_team_workflow_id IS NOT NULL GROUP BY organization_id
    """))

    op.create_table(
        "task_work_schedules",
        sa.Column("organization_id", sa.Uuid(), sa.ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("daily_target_hours", sa.Numeric(4, 2), nullable=False),
        sa.Column("shift_start", sa.Time(), nullable=False),
        sa.Column("shift_end", sa.Time(), nullable=False),
        sa.Column("working_days", sa.JSON(), nullable=False),
        sa.Column("breaks", sa.JSON(), nullable=False),
        sa.Column("updated_by_user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )


def downgrade() -> None:
    op.drop_table("task_work_schedules")
    op.execute(sa.text("""
        UPDATE tasks SET sub_task_code = 'IT-' || inter_team_sequence WHERE inter_team_workflow_id IS NOT NULL
    """))
    op.drop_table("inter_team_counters")
    op.drop_index("ix_inter_team_workflows_adops_flow", table_name="inter_team_workflows")
    op.drop_constraint("fk_inter_team_workflows_adops_flow", "inter_team_workflows", type_="foreignkey")
    op.drop_column("inter_team_workflows", "is_adops_final")
    op.drop_column("inter_team_workflows", "adops_project_order")
    op.drop_column("inter_team_workflows", "adops_flow_id")
    op.drop_table("adops_flows")
