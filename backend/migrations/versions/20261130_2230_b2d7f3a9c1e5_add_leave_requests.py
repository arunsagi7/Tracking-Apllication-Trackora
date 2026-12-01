"""add leave_requests (leave / permission requests)

Revision ID: b2d7f3a9c1e5
Revises: a9c1e4f7b2d6
Create Date: 2026-11-30 22:30:00
"""

from alembic import op
import sqlalchemy as sa

revision = "b2d7f3a9c1e5"
down_revision = "a9c1e4f7b2d6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "leave_requests",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("employee_id", sa.Uuid(), nullable=False),
        sa.Column("request_type", sa.Enum("LEAVE", "PERMISSION", name="leave_type"), nullable=False),
        sa.Column("subject", sa.String(length=200), nullable=False),
        sa.Column("reason", sa.Text(), server_default="", nullable=False),
        sa.Column("start_date", sa.Date(), nullable=True),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("start_time", sa.Time(), nullable=True),
        sa.Column("end_time", sa.Time(), nullable=True),
        sa.Column(
            "status",
            sa.Enum("PENDING", "APPROVED", "REJECTED", name="leave_status"),
            server_default="PENDING",
            nullable=False,
        ),
        sa.Column("decision_note", sa.Text(), server_default="", nullable=False),
        sa.Column("decided_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_leave_requests_organization"),
        sa.ForeignKeyConstraint(
            ["employee_id", "organization_id"],
            ["employees.id", "employees.organization_id"],
            name="fk_leave_requests_employee_org",
        ),
        sa.ForeignKeyConstraint(
            ["decided_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_leave_requests_decider"
        ),
    )
    op.create_index("ix_leave_requests_org_status", "leave_requests", ["organization_id", "status"])
    op.create_index("ix_leave_requests_org_employee", "leave_requests", ["organization_id", "employee_id"])


def downgrade() -> None:
    op.drop_index("ix_leave_requests_org_employee", table_name="leave_requests")
    op.drop_index("ix_leave_requests_org_status", table_name="leave_requests")
    op.drop_table("leave_requests")
    sa.Enum(name="leave_status").drop(op.get_bind(), checkfirst=True)
    sa.Enum(name="leave_type").drop(op.get_bind(), checkfirst=True)
