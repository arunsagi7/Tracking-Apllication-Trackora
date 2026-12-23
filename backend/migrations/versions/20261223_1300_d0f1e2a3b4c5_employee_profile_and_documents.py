"""add employee profile fields and private employee documents

Revision ID: d0f1e2a3b4c5
Revises: e7f8a9b0c1d2
Create Date: 2026-12-23 13:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "d0f1e2a3b4c5"
down_revision = "e7f8a9b0c1d2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("employees", sa.Column("profile_data", sa.JSON(), nullable=False, server_default=sa.text("'{}'")))
    op.create_table(
        "employee_documents",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("document_type", sa.String(length=20), nullable=False),
        sa.Column("filename", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("object_key", sa.String(length=500), nullable=False),
        sa.Column("uploaded_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["employee_id", "organization_id"], ["employees.id", "employees.organization_id"], ondelete="CASCADE", name="fk_employee_documents_employee_org"),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["uploaded_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("object_key"),
    )
    op.create_index("ix_employee_documents_org_employee", "employee_documents", ["organization_id", "employee_id"])


def downgrade() -> None:
    op.drop_index("ix_employee_documents_org_employee", table_name="employee_documents")
    op.drop_table("employee_documents")
    op.drop_column("employees", "profile_data")
