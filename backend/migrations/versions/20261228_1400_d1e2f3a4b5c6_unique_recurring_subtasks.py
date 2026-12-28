"""Make legacy recurring occurrence subtask codes unique per organization/prefix.

Recurring series intentionally share one RTASK code. Each dated occurrence must
have its own subtask code. Older data may contain duplicate recurring subtask
codes from the per-series allocation logic, so retain the earliest code and
move later duplicates above the current high-water mark.
"""

from alembic import op
import sqlalchemy as sa

revision = "20261228_1400_d1e2f3a4b5c6"
down_revision = "c3d4e5f6a7b9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("""
        WITH parsed AS (
            SELECT id,
                   organization_id,
                   split_part(sub_task_code, '-', 1) AS prefix,
                   split_part(sub_task_code, '-', 2)::bigint AS number,
                   generated_for_date,
                   row_number() OVER (
                       PARTITION BY organization_id, sub_task_code
                       ORDER BY generated_for_date NULLS FIRST, created_at, id
                   ) AS duplicate_rank
            FROM tasks
            WHERE recurring_source_id IS NOT NULL
              AND sub_task_code ~ '^[A-Z0-9]+-[0-9]+$'
        ), duplicates AS (
            SELECT id,
                   organization_id,
                   prefix,
                   row_number() OVER (
                       PARTITION BY organization_id, prefix
                       ORDER BY generated_for_date NULLS FIRST, id
                   ) AS duplicate_sequence
            FROM parsed
            WHERE duplicate_rank > 1
        ), high_water AS (
            SELECT organization_id, prefix, max(number) AS max_number
            FROM parsed
            GROUP BY organization_id, prefix
        )
        UPDATE tasks AS task
        SET sub_task_code = duplicates.prefix || '-' ||
                            (high_water.max_number + duplicates.duplicate_sequence)::text
        FROM duplicates
        JOIN high_water USING (organization_id, prefix)
        WHERE task.id = duplicates.id
    """))


def downgrade() -> None:
    # Reintroducing duplicate occurrence identifiers would make history ambiguous.
    pass
