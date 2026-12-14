"""allow normal tasks to remain unassigned in the backlog"""

from alembic import op
import sqlalchemy as sa


revision = "7a1c9e3b5d2f"
down_revision = "4e7b9a2c1d30"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("tasks", "assigned_to_employee_id", existing_type=sa.Uuid(), nullable=True)


def downgrade() -> None:
    op.execute("UPDATE tasks SET assigned_to_employee_id = (SELECT id FROM employees WHERE employees.organization_id = tasks.organization_id ORDER BY employees.created_at LIMIT 1) WHERE assigned_to_employee_id IS NULL")
    op.alter_column("tasks", "assigned_to_employee_id", existing_type=sa.Uuid(), nullable=False)
