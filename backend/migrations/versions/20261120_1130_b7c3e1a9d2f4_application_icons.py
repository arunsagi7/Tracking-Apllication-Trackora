"""application icons

Revision ID: b7c3e1a9d2f4
Revises: 52a0ffef0bcc
Create Date: 2026-11-20 11:30:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b7c3e1a9d2f4'
down_revision: Union[str, Sequence[str], None] = '52a0ffef0bcc'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('application_icons',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('organization_id', sa.Uuid(), nullable=False),
    sa.Column('app_key', sa.String(length=255), nullable=False),
    sa.Column('app_name', sa.String(length=255), nullable=False),
    sa.Column('display_name', sa.String(length=120), nullable=True),
    sa.Column('icon_png', sa.LargeBinary(), nullable=False),
    sa.Column('uploaded_by_employee_id', sa.Uuid(), nullable=True),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['organization_id'], ['organizations.id'], name=op.f('fk_application_icons_organization_id_organizations'), ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['uploaded_by_employee_id'], ['employees.id'], name=op.f('fk_application_icons_uploaded_by_employee_id_employees'), ondelete='SET NULL'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_application_icons')),
    sa.UniqueConstraint('organization_id', 'app_key', name='uq_app_icon_org_app')
    )
    op.create_index('ix_app_icon_org', 'application_icons', ['organization_id'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_app_icon_org', table_name='application_icons')
    op.drop_table('application_icons')
