"""add organization managed dropdown catalogs

Revision ID: c8e1f3a5b7d9
Revises: d0f1e2a3b4c5
Create Date: 2026-12-23 16:00:00
"""

import uuid
from datetime import datetime, timezone

from alembic import op
import sqlalchemy as sa

revision = "c8e1f3a5b7d9"
down_revision = "d0f1e2a3b4c5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "organization_structure_options",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("category", sa.String(length=30), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("organization_id", "category", "name", name="uq_org_structure_category_name"),
    )
    op.create_index("ix_org_structure_org_category", "organization_structure_options", ["organization_id", "category"])

    bind = op.get_bind()
    org_ids = bind.execute(sa.text("SELECT id FROM organizations")).scalars().all()
    table = sa.table(
        "organization_structure_options",
        sa.column("id", sa.Uuid()), sa.column("organization_id", sa.Uuid()),
        sa.column("category", sa.String()), sa.column("name", sa.String()), sa.column("description", sa.Text()),
        sa.column("created_at", sa.DateTime(timezone=True)),
    )
    defaults = {
        "ROLE": ["Employee", "Consultant", "Team Lead", "Manager"],
        "BUSINESS_UNIT": ["Superbae", "Billiontag"],
        "FUNCTION": ["Revenue", "Production"],
    }
    created_at = datetime.now(timezone.utc)
    rows = [
        {"id": uuid.uuid4(), "organization_id": organization_id, "category": category, "name": name, "description": None, "created_at": created_at}
        for organization_id in org_ids for category, names in defaults.items() for name in names
    ]
    if rows:
        op.bulk_insert(table, rows)


def downgrade() -> None:
    op.drop_index("ix_org_structure_org_category", table_name="organization_structure_options")
    op.drop_table("organization_structure_options")
