"""add organization-scoped recurring task definitions and occurrences"""

from alembic import op
import sqlalchemy as sa


revision = "4e7b9a2c1d30"
down_revision = "29c6f4a1b8d3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "recurring_task_definitions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("task_name", sa.String(255), nullable=False),
        sa.Column("project_name", sa.String(255), nullable=False, server_default=""),
        sa.Column("task_details", sa.Text(), nullable=False, server_default=""),
        sa.Column("assigned_to_employee_id", sa.Uuid(), nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("priority", sa.Enum("LOW", "MEDIUM", "HIGH", name="task_priority", create_type=False), nullable=False),
        sa.Column("allotted_time", sa.Numeric(8, 2), nullable=True),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("weekdays", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("excluded_dates", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["assigned_to_employee_id", "organization_id"], ["employees.id", "employees.organization_id"], name="fk_recurring_assignee_org"),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_recurring_org_active", "recurring_task_definitions", ["organization_id", "is_active"])
    op.add_column("tasks", sa.Column("recurring_source_id", sa.Uuid(), nullable=True))
    op.add_column("tasks", sa.Column("generated_for_date", sa.Date(), nullable=True))
    op.create_foreign_key("fk_tasks_recurring_source_id_recurring_task_definitions", "tasks", "recurring_task_definitions", ["recurring_source_id"], ["id"], ondelete="SET NULL")
    op.create_index("ix_tasks_recurring_source_date", "tasks", ["recurring_source_id", "generated_for_date"])
    op.create_index("uq_tasks_recurring_source_day", "tasks", ["recurring_source_id", "generated_for_date"], unique=True, postgresql_where=sa.text("recurring_source_id IS NOT NULL"))


def downgrade() -> None:
    op.drop_index("uq_tasks_recurring_source_day", table_name="tasks")
    op.drop_index("ix_tasks_recurring_source_date", table_name="tasks")
    op.drop_constraint("fk_tasks_recurring_source_id_recurring_task_definitions", "tasks", type_="foreignkey")
    op.drop_column("tasks", "generated_for_date")
    op.drop_column("tasks", "recurring_source_id")
    op.drop_index("ix_recurring_org_active", table_name="recurring_task_definitions")
    op.drop_table("recurring_task_definitions")
