"""attendance work sessions break sessions attendance settings

Revision ID: aeadf4deede2
Revises: 8da4eb1cbaee
Create Date: 2026-11-03 11:28:41.588306
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = 'aeadf4deede2'
down_revision: Union[str, Sequence[str], None] = '8da4eb1cbaee'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


session_status = postgresql.ENUM('ACTIVE', 'COMPLETED', name='session_status', create_type=False)


def upgrade() -> None:
    # Hand-adjusted: (1) employees needs its (id, organization_id) unique key BEFORE the composite
    # foreign keys that reference it; (2) the shared session_status enum type is created once.
    op.create_unique_constraint('uq_employees_id_org', 'employees', ['id', 'organization_id'])
    session_status.create(op.get_bind(), checkfirst=True)
    op.create_table('organization_attendance_settings',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('organization_id', sa.Uuid(), nullable=False),
    sa.Column('timezone', sa.String(length=64), server_default='UTC', nullable=False),
    sa.Column('working_days', postgresql.ARRAY(sa.SmallInteger()), server_default=sa.text("'{0,1,2,3,4}'"), nullable=False),
    sa.Column('expected_start_time', sa.Time(), server_default='09:00', nullable=False),
    sa.Column('expected_end_time', sa.Time(), server_default='18:00', nullable=False),
    sa.Column('grace_period_minutes', sa.Integer(), server_default=sa.text('15'), nullable=False),
    sa.Column('half_day_min_hours', sa.Numeric(precision=4, scale=2), server_default=sa.text('4.0'), nullable=False),
    sa.Column('updated_by_user_id', sa.Uuid(), nullable=True),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('expected_start_time < expected_end_time', name=op.f('ck_organization_attendance_settings_ck_att_settings_hours')),
    sa.CheckConstraint('grace_period_minutes BETWEEN 0 AND 240', name=op.f('ck_organization_attendance_settings_ck_att_settings_grace')),
    sa.CheckConstraint('half_day_min_hours BETWEEN 0 AND 24', name=op.f('ck_organization_attendance_settings_ck_att_settings_half_day')),
    sa.ForeignKeyConstraint(['organization_id'], ['organizations.id'], name=op.f('fk_organization_attendance_settings_organization_id_organizations')),
    sa.ForeignKeyConstraint(['updated_by_user_id'], ['users.id'], name=op.f('fk_organization_attendance_settings_updated_by_user_id_users'), ondelete='SET NULL'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_organization_attendance_settings')),
    sa.UniqueConstraint('organization_id', name=op.f('uq_organization_attendance_settings_organization_id'))
    )
    op.create_table('attendance',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('organization_id', sa.Uuid(), nullable=False),
    sa.Column('employee_id', sa.Uuid(), nullable=False),
    sa.Column('attendance_date', sa.Date(), nullable=False),
    sa.Column('status', sa.Enum('PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'ON_LEAVE', name='attendance_status'), nullable=False),
    sa.Column('first_clock_in', sa.DateTime(timezone=True), nullable=True),
    sa.Column('last_clock_out', sa.DateTime(timezone=True), nullable=True),
    sa.Column('total_work_seconds', sa.Integer(), server_default=sa.text('0'), nullable=False),
    sa.Column('total_break_seconds', sa.Integer(), server_default=sa.text('0'), nullable=False),
    sa.Column('notes', sa.Text(), nullable=True),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('total_work_seconds >= 0 AND total_break_seconds >= 0', name=op.f('ck_attendance_ck_attendance_totals')),
    sa.ForeignKeyConstraint(['employee_id', 'organization_id'], ['employees.id', 'employees.organization_id'], name='fk_attendance_employee_org'),
    sa.ForeignKeyConstraint(['organization_id'], ['organizations.id'], name=op.f('fk_attendance_organization_id_organizations')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_attendance')),
    sa.UniqueConstraint('id', 'organization_id', name='uq_attendance_id_org'),
    sa.UniqueConstraint('organization_id', 'employee_id', 'attendance_date', name='uq_attendance_org_employee_date')
    )
    op.create_index('ix_attendance_org_date', 'attendance', ['organization_id', 'attendance_date'], unique=False)
    op.create_table('work_sessions',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('organization_id', sa.Uuid(), nullable=False),
    sa.Column('employee_id', sa.Uuid(), nullable=False),
    sa.Column('attendance_id', sa.Uuid(), nullable=False),
    sa.Column('clock_in_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('clock_out_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('status', session_status, nullable=False),
    sa.Column('total_work_seconds', sa.Integer(), server_default=sa.text('0'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("(status = 'ACTIVE') = (clock_out_at IS NULL)", name=op.f('ck_work_sessions_ck_work_sessions_status_matches_clock_out')),
    sa.CheckConstraint('clock_out_at IS NULL OR clock_out_at >= clock_in_at', name=op.f('ck_work_sessions_ck_work_sessions_order')),
    sa.CheckConstraint('total_work_seconds >= 0', name=op.f('ck_work_sessions_ck_work_sessions_total')),
    sa.ForeignKeyConstraint(['attendance_id', 'organization_id'], ['attendance.id', 'attendance.organization_id'], name='fk_work_sessions_attendance_org'),
    sa.ForeignKeyConstraint(['employee_id', 'organization_id'], ['employees.id', 'employees.organization_id'], name='fk_work_sessions_employee_org'),
    sa.ForeignKeyConstraint(['organization_id'], ['organizations.id'], name=op.f('fk_work_sessions_organization_id_organizations')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_work_sessions')),
    sa.UniqueConstraint('id', 'organization_id', name='uq_work_sessions_id_org')
    )
    op.create_index('ix_work_sessions_attendance', 'work_sessions', ['attendance_id'], unique=False)
    op.create_index('ix_work_sessions_org_employee_in', 'work_sessions', ['organization_id', 'employee_id', 'clock_in_at'], unique=False)
    op.create_index('uq_work_sessions_one_active_per_employee', 'work_sessions', ['employee_id'], unique=True, postgresql_where=sa.text("status = 'ACTIVE'"))
    op.create_table('break_sessions',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('organization_id', sa.Uuid(), nullable=False),
    sa.Column('employee_id', sa.Uuid(), nullable=False),
    sa.Column('work_session_id', sa.Uuid(), nullable=False),
    sa.Column('break_start_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('break_end_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('duration_seconds', sa.Integer(), server_default=sa.text('0'), nullable=False),
    sa.Column('status', session_status, nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("(status = 'ACTIVE') = (break_end_at IS NULL)", name=op.f('ck_break_sessions_ck_break_sessions_status_matches_end')),
    sa.CheckConstraint('break_end_at IS NULL OR break_end_at >= break_start_at', name=op.f('ck_break_sessions_ck_break_sessions_order')),
    sa.CheckConstraint('duration_seconds >= 0', name=op.f('ck_break_sessions_ck_break_sessions_duration')),
    sa.ForeignKeyConstraint(['employee_id', 'organization_id'], ['employees.id', 'employees.organization_id'], name='fk_break_sessions_employee_org'),
    sa.ForeignKeyConstraint(['organization_id'], ['organizations.id'], name=op.f('fk_break_sessions_organization_id_organizations')),
    sa.ForeignKeyConstraint(['work_session_id', 'organization_id'], ['work_sessions.id', 'work_sessions.organization_id'], name='fk_break_sessions_session_org'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_break_sessions'))
    )
    op.create_index('ix_break_sessions_session', 'break_sessions', ['work_session_id'], unique=False)
    op.create_index('uq_break_sessions_one_active_per_session', 'break_sessions', ['work_session_id'], unique=True, postgresql_where=sa.text("status = 'ACTIVE'"))
    # ### end Alembic commands ###


def downgrade() -> None:
    # ### commands auto generated by Alembic - please adjust! ###
    op.drop_index('uq_break_sessions_one_active_per_session', table_name='break_sessions', postgresql_where=sa.text("status = 'ACTIVE'"))
    op.drop_index('ix_break_sessions_session', table_name='break_sessions')
    op.drop_table('break_sessions')
    op.drop_index('uq_work_sessions_one_active_per_employee', table_name='work_sessions', postgresql_where=sa.text("status = 'ACTIVE'"))
    op.drop_index('ix_work_sessions_org_employee_in', table_name='work_sessions')
    op.drop_index('ix_work_sessions_attendance', table_name='work_sessions')
    op.drop_table('work_sessions')
    op.drop_index('ix_attendance_org_date', table_name='attendance')
    op.drop_table('attendance')
    op.drop_table('organization_attendance_settings')
    op.drop_constraint('uq_employees_id_org', 'employees', type_='unique')
    op.execute('DROP TYPE IF EXISTS attendance_status')
    op.execute('DROP TYPE IF EXISTS session_status')
    # ### end Alembic commands ###
