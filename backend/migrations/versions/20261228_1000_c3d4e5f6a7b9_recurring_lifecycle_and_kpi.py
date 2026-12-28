"""HRMS recurring task lifecycle and task KPI

* task_status gains MISSED, EXPIRED and REJECTED (how a recurring day can end besides COMPLETED) and
  task_activity_action gains REJECTED.
* One RTASK-n per recurring schedule: the schedule stores it and every occurrence shares it. An existing
  schedule keeps the lowest number its occurrences already had, so that ID stays familiar. The unique rule on
  tasks.task_code now covers non-recurring tasks only.
* recurring_task_definitions.generated_through: the last day occurrences were created for.
* recurring_task_definitions.deleted_at: a deleted schedule stays (hidden) while worked occurrences need it.
* weekly_kpi_overrides and recurring_kpi_targets.

Revision ID: c3d4e5f6a7b9
Revises: b2c3d4e5f6a7
Create Date: 2026-12-28 10:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "c3d4e5f6a7b9"
down_revision = "b2c3d4e5f6a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        for value in ("MISSED", "EXPIRED", "REJECTED"):
            op.execute(f"ALTER TYPE task_status ADD VALUE IF NOT EXISTS '{value}'")
        op.execute("ALTER TYPE task_activity_action ADD VALUE IF NOT EXISTS 'REJECTED'")

    op.add_column("recurring_task_definitions", sa.Column("task_code", sa.String(30), nullable=True))
    op.add_column("recurring_task_definitions", sa.Column("generated_through", sa.Date(), nullable=True))
    op.add_column("recurring_task_definitions", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))
    op.execute(sa.text("""
        UPDATE recurring_task_definitions d
        SET task_code = 'RTASK-' || s.number, generated_through = s.last_day
        FROM (
            SELECT recurring_source_id,
                   min(substring(task_code FROM '^RTASK-([0-9]+)$')::bigint) AS number,
                   max(generated_for_date) AS last_day
            FROM tasks WHERE recurring_source_id IS NOT NULL GROUP BY recurring_source_id
        ) s
        WHERE s.recurring_source_id = d.id AND s.number IS NOT NULL
    """))
    # Schedules without occurrences continue after the highest number in use in their organization.
    op.execute(sa.text("""
        UPDATE recurring_task_definitions d
        SET task_code = 'RTASK-' || (n.highest + n.position)
        FROM (
            SELECT r.id, row_number() OVER (PARTITION BY r.organization_id ORDER BY r.created_at, r.id) AS position,
                   coalesce((SELECT max(substring(t.task_code FROM '^RTASK-([0-9]+)$')::bigint)
                             FROM tasks t WHERE t.organization_id = r.organization_id), 0) AS highest
            FROM recurring_task_definitions r WHERE r.task_code IS NULL
        ) n
        WHERE n.id = d.id
    """))
    op.alter_column("recurring_task_definitions", "task_code", nullable=False)
    op.create_unique_constraint("uq_recurring_org_code", "recurring_task_definitions", ["organization_id", "task_code"])

    op.drop_constraint("uq_tasks_org_code", "tasks", type_="unique")
    op.create_index("uq_tasks_org_code", "tasks", ["organization_id", "task_code"], unique=True,
                    postgresql_where=sa.text("recurring_source_id IS NULL"))
    op.execute(sa.text(
        "UPDATE tasks t SET task_code = d.task_code FROM recurring_task_definitions d "
        "WHERE t.recurring_source_id = d.id AND t.task_code <> d.task_code"
    ))

    op.create_table(
        "weekly_kpi_overrides",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("week_start", sa.Date(), nullable=False),
        sa.Column("percentage", sa.Numeric(5, 2), nullable=False),
        sa.Column("updated_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_weekly_kpi_overrides")),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"],
                                name=op.f("fk_weekly_kpi_overrides_organization_id_organizations")),
        sa.ForeignKeyConstraint(["updated_by_user_id"], ["users.id"], ondelete="SET NULL",
                                name=op.f("fk_weekly_kpi_overrides_updated_by_user_id_users")),
        sa.ForeignKeyConstraint(["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
                                name="fk_weekly_kpi_overrides_employee_org", ondelete="CASCADE"),
        sa.UniqueConstraint("employee_id", "week_start", name="uq_weekly_kpi_overrides_employee_week"),
        sa.CheckConstraint("percentage >= 0 AND percentage <= 100", name=op.f("ck_weekly_kpi_overrides_percentage_range")),
    )
    op.create_index("ix_weekly_kpi_overrides_org_week", "weekly_kpi_overrides", ["organization_id", "week_start"])

    op.create_table(
        "recurring_kpi_targets",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("project_name", sa.String(255), nullable=False),
        sa.Column("metric_name", sa.String(150), nullable=False),
        sa.Column("target_month", sa.Date(), nullable=False),
        sa.Column("monthly_target", sa.Integer(), nullable=False),
        sa.Column("incentive_override", sa.Numeric(5, 2), nullable=True),
        sa.Column("is_active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_recurring_kpi_targets")),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"],
                                name=op.f("fk_recurring_kpi_targets_organization_id_organizations")),
        sa.ForeignKeyConstraint(["employee_id", "organization_id"], ["employees.id", "employees.organization_id"],
                                name="fk_recurring_kpi_targets_employee_org", ondelete="CASCADE"),
        sa.CheckConstraint("monthly_target > 0", name=op.f("ck_recurring_kpi_targets_monthly_target_positive")),
        sa.CheckConstraint("incentive_override IS NULL OR (incentive_override >= 0 AND incentive_override <= 100)",
                           name=op.f("ck_recurring_kpi_targets_incentive_range")),
    )
    op.create_index("ix_recurring_kpi_targets_org_month", "recurring_kpi_targets", ["organization_id", "target_month"])
    op.create_index(
        "uq_recurring_kpi_targets_metric_month", "recurring_kpi_targets",
        ["employee_id", sa.text("lower(project_name)"), sa.text("lower(metric_name)"), "target_month"], unique=True,
    )


def downgrade() -> None:
    op.drop_table("recurring_kpi_targets")
    op.drop_table("weekly_kpi_overrides")
    # Older versions know neither the new outcomes nor shared IDs: a closed day becomes CANCELLED, and all but
    # the first occurrence of a schedule get new numbers. PostgreSQL keeps the (unused) enum values.
    op.execute(sa.text("UPDATE tasks SET status = 'CANCELLED' WHERE status::text IN ('MISSED', 'EXPIRED', 'REJECTED')"))
    op.execute(sa.text("UPDATE task_activity_logs SET to_status = NULL WHERE to_status::text IN ('MISSED', 'EXPIRED', 'REJECTED')"))
    op.execute(sa.text("UPDATE task_activity_logs SET from_status = NULL WHERE from_status::text IN ('MISSED', 'EXPIRED', 'REJECTED')"))
    op.execute(sa.text("UPDATE task_activity_logs SET action = 'EDITED' WHERE action::text = 'REJECTED'"))
    op.execute(sa.text("""
        UPDATE tasks t SET task_code = 'RTASK-' || (n.highest + n.position)
        FROM (
            SELECT x.id, x.highest, row_number() OVER (PARTITION BY x.organization_id ORDER BY x.generated_for_date, x.id) AS position
            FROM (
                SELECT id, organization_id, generated_for_date,
                       row_number() OVER (PARTITION BY recurring_source_id ORDER BY generated_for_date, id) AS place,
                       (SELECT max(substring(o.task_code FROM '^RTASK-([0-9]+)$')::bigint) FROM tasks o
                        WHERE o.organization_id = tasks.organization_id) AS highest
                FROM tasks WHERE recurring_source_id IS NOT NULL
            ) x WHERE x.place > 1
        ) n
        WHERE n.id = t.id
    """))
    op.drop_index("uq_tasks_org_code", table_name="tasks")
    op.create_unique_constraint("uq_tasks_org_code", "tasks", ["organization_id", "task_code"])
    op.drop_constraint("uq_recurring_org_code", "recurring_task_definitions", type_="unique")
    op.drop_column("recurring_task_definitions", "deleted_at")
    op.drop_column("recurring_task_definitions", "generated_through")
    op.drop_column("recurring_task_definitions", "task_code")
