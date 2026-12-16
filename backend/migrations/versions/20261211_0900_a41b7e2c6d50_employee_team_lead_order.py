"""add department TL order to employee profiles"""

from alembic import op
import sqlalchemy as sa


revision = "a41b7e2c6d50"
down_revision = "92c4a71f6b3d"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("employees", sa.Column("team_lead_order", sa.Integer(), nullable=True))
    op.create_index(
        "uq_employees_department_tl_order",
        "employees",
        ["organization_id", "department_id", "team_lead_order"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_employees_department_tl_order", table_name="employees")
    op.drop_column("employees", "team_lead_order")
