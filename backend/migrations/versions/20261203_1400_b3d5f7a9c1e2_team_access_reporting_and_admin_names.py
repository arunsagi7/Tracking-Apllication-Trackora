"""add users.full_name and employees.reports_to_user_id (Team Access reporting & admin names)

Revision ID: b3d5f7a9c1e2
Revises: a2c4e6f8b1d3
Create Date: 2026-12-03 14:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "b3d5f7a9c1e2"
down_revision = "a2c4e6f8b1d3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("full_name", sa.String(length=120), nullable=True))
    op.add_column("employees", sa.Column("reports_to_user_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_employees_reports_to_org",
        "employees",
        "users",
        ["reports_to_user_id", "organization_id"],
        ["id", "organization_id"],
    )
    op.create_index(
        "ix_employees_org_reports_to",
        "employees",
        ["organization_id", "reports_to_user_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_employees_org_reports_to", table_name="employees")
    op.drop_constraint("fk_employees_reports_to_org", "employees", type_="foreignkey")
    op.drop_column("employees", "reports_to_user_id")
    op.drop_column("users", "full_name")
