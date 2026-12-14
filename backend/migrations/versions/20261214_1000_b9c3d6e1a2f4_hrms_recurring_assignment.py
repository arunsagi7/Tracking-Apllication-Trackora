"""Allow unassigned recurring tasks and persist their department and reporter."""

from alembic import op
import sqlalchemy as sa


revision = "b9c3d6e1a2f4"
down_revision = "a41b7e2c6d50"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("fk_recurring_assignee_org", "recurring_task_definitions", type_="foreignkey")
    op.alter_column("recurring_task_definitions", "assigned_to_employee_id", nullable=True)
    op.add_column("recurring_task_definitions", sa.Column("department_id", sa.Uuid(), nullable=True))
    op.add_column("recurring_task_definitions", sa.Column("reporter_user_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_recurring_assignee_org", "recurring_task_definitions", "employees",
        ["assigned_to_employee_id", "organization_id"], ["id", "organization_id"],
    )
    op.create_foreign_key(
        "fk_recurring_department_org", "recurring_task_definitions", "departments",
        ["department_id", "organization_id"], ["id", "organization_id"],
    )
    op.create_foreign_key(
        "fk_recurring_reporter", "recurring_task_definitions", "users", ["reporter_user_id"], ["id"], ondelete="SET NULL",
    )
    op.execute(sa.text(
        "UPDATE recurring_task_definitions AS rule "
        "SET department_id = employee.department_id "
        "FROM employees AS employee "
        "WHERE rule.assigned_to_employee_id = employee.id AND rule.department_id IS NULL"
    ))
    op.execute(sa.text(
        "UPDATE recurring_task_definitions "
        "SET reporter_user_id = created_by_user_id "
        "WHERE reporter_user_id IS NULL"
    ))


def downgrade() -> None:
    op.drop_constraint("fk_recurring_reporter", "recurring_task_definitions", type_="foreignkey")
    op.drop_constraint("fk_recurring_department_org", "recurring_task_definitions", type_="foreignkey")
    op.drop_constraint("fk_recurring_assignee_org", "recurring_task_definitions", type_="foreignkey")
    op.drop_column("recurring_task_definitions", "reporter_user_id")
    op.drop_column("recurring_task_definitions", "department_id")
    op.alter_column("recurring_task_definitions", "assigned_to_employee_id", nullable=False)
    op.create_foreign_key(
        "fk_recurring_assignee_org", "recurring_task_definitions", "employees",
        ["assigned_to_employee_id", "organization_id"], ["id", "organization_id"],
    )
