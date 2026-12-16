"""store the selected task reporter"""

from alembic import op
import sqlalchemy as sa


revision = "8b2d4f6a1c3e"
down_revision = "7a1c9e3b5d2f"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tasks", sa.Column("reporter_user_id", sa.Uuid(), nullable=True))
    op.create_foreign_key("fk_tasks_reporter", "tasks", "users", ["reporter_user_id"], ["id"], ondelete="SET NULL")


def downgrade() -> None:
    op.drop_constraint("fk_tasks_reporter", "tasks", type_="foreignkey")
    op.drop_column("tasks", "reporter_user_id")
