"""live monitoring authorization (admin-direct mode, policy v4)

Revision ID: c4d8f2a6e1b3
Revises: b7c3e1a9d2f4
Create Date: 2026-11-21 17:00:00

Adds the organization-level authorization for admin-direct live monitoring and marks every screen-share request
with its mode. Existing rows become CONSENT requests: nothing about the current consent workflow changes.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'c4d8f2a6e1b3'
down_revision: Union[str, Sequence[str], None] = 'b7c3e1a9d2f4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('live_monitoring_authorizations',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('organization_id', sa.Uuid(), nullable=False),
    sa.Column('policy_version', sa.String(length=32), nullable=False),
    sa.Column('authorization_reference', sa.String(length=120), nullable=False),
    sa.Column('legal_review_reference', sa.String(length=200), nullable=False),
    sa.Column('legal_review_approved_on', sa.Date(), nullable=False),
    sa.Column('approved_by_user_id', sa.Uuid(), nullable=False),
    sa.Column('notice_published_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('effective_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('revoked_by_user_id', sa.Uuid(), nullable=True),
    sa.Column('revocation_reason', sa.String(length=200), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('effective_at > notice_published_at', name=op.f('ck_live_monitoring_authorizations_effective_after_notice')),
    sa.ForeignKeyConstraint(['organization_id'], ['organizations.id'], name='fk_live_monitoring_auth_org'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_live_monitoring_authorizations'))
    )
    op.create_index('uq_live_monitoring_auth_one_open_per_org', 'live_monitoring_authorizations', ['organization_id'],
                    unique=True, postgresql_where=sa.text('revoked_at IS NULL'))

    op.add_column('screen_share_requests', sa.Column('mode', sa.String(length=8), server_default=sa.text("'CONSENT'"), nullable=False))
    op.add_column('screen_share_requests', sa.Column('reason', sa.String(length=500), nullable=True))
    op.add_column('screen_share_requests', sa.Column('authorization_id', sa.Uuid(), nullable=True))
    op.add_column('screen_share_requests', sa.Column('department_id', sa.Uuid(), nullable=True))
    op.create_foreign_key('fk_screen_share_authorization', 'screen_share_requests', 'live_monitoring_authorizations',
                          ['authorization_id'], ['id'])
    op.create_check_constraint(op.f('ck_screen_share_requests_mode_valid'), 'screen_share_requests',
                               "mode IN ('CONSENT','DIRECT')")
    op.create_check_constraint(op.f('ck_screen_share_requests_direct_needs_authorization_and_reason'), 'screen_share_requests',
                               "mode <> 'DIRECT' OR (authorization_id IS NOT NULL AND reason IS NOT NULL)")


def downgrade() -> None:
    op.drop_constraint(op.f('ck_screen_share_requests_direct_needs_authorization_and_reason'), 'screen_share_requests', type_='check')
    op.drop_constraint(op.f('ck_screen_share_requests_mode_valid'), 'screen_share_requests', type_='check')
    op.drop_constraint('fk_screen_share_authorization', 'screen_share_requests', type_='foreignkey')
    op.drop_column('screen_share_requests', 'department_id')
    op.drop_column('screen_share_requests', 'authorization_id')
    op.drop_column('screen_share_requests', 'reason')
    op.drop_column('screen_share_requests', 'mode')
    op.drop_index('uq_live_monitoring_auth_one_open_per_org', table_name='live_monitoring_authorizations',
                  postgresql_where=sa.text('revoked_at IS NULL'))
    op.drop_table('live_monitoring_authorizations')
