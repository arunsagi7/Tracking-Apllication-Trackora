"""add HRMS task project and request workflow tables/metadata"""

from alembic import op
import sqlalchemy as sa


revision = "92c4a71f6b3d"
down_revision = "8b2d4f6a1c3e"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    task_project_mode = sa.Enum("NORMAL", "RECURRING", name="task_project_mode", create_type=False)
    task_request_status = sa.Enum("PENDING", "ACCEPTED", "REJECTED", name="task_request_status", create_type=False)
    task_request_attachment_kind = sa.Enum(
        "REQUEST", "REWORK", "RESPONSE", name="task_request_attachment_kind", create_type=False
    )
    task_project_mode.create(bind, checkfirst=True)
    task_request_status.create(bind, checkfirst=True)
    task_request_attachment_kind.create(bind, checkfirst=True)

    op.add_column("tasks", sa.Column("department", sa.String(100), nullable=False, server_default=""))
    op.add_column("tasks", sa.Column("assigned_to_admin_user_id", sa.Uuid(), nullable=True))
    op.add_column(
        "tasks",
        sa.Column("department_request_status", sa.String(20), nullable=False, server_default="not_requested"),
    )
    op.add_column("tasks", sa.Column("department_request_decided_by_user_id", sa.Uuid(), nullable=True))
    op.add_column("tasks", sa.Column("department_request_recipient_employee_id", sa.Uuid(), nullable=True))
    op.add_column("tasks", sa.Column("department_request_decided_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column(
        "tasks",
        sa.Column("task_creation_attachments", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.add_column("tasks", sa.Column("last_activity", sa.DateTime(timezone=True), nullable=True))
    op.create_foreign_key(
        "fk_tasks_assigned_to_admin_user_id_users", "tasks", "users",
        ["assigned_to_admin_user_id"], ["id"], ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_tasks_department_request_decider_users", "tasks", "users",
        ["department_request_decided_by_user_id"], ["id"], ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_tasks_department_request_recipient_employees", "tasks", "employees",
        ["department_request_recipient_employee_id"], ["id"], ondelete="SET NULL",
    )
    op.create_index("ix_tasks_department_request_status", "tasks", ["organization_id", "department_request_status"])
    op.execute("UPDATE tasks SET department = departments.name FROM departments WHERE tasks.department_id = departments.id")
    op.execute("UPDATE tasks SET last_activity = updated_at WHERE last_activity IS NULL")

    op.create_table(
        "tasks_taskproject",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("project_name", sa.String(255), nullable=False),
        sa.Column("department_id", sa.Uuid(), nullable=True),
        sa.Column("mode", task_project_mode, nullable=False, server_default="NORMAL"),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_tasks_taskproject_org"),
        sa.ForeignKeyConstraint(
            ["department_id", "organization_id"], ["departments.id", "departments.organization_id"],
            name="fk_tasks_taskproject_department_org",
        ),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_tasks_taskproject_creator"),
        sa.PrimaryKeyConstraint("id", name="pk_tasks_taskproject"),
    )
    op.create_index("ix_tasks_taskproject_org_mode", "tasks_taskproject", ["organization_id", "mode"])
    op.create_index(
        "uq_tasks_taskproject_org_project_mode_department", "tasks_taskproject",
        ["organization_id", "project_name", "mode", "department_id"], unique=True,
        postgresql_where=sa.text("department_id IS NOT NULL"),
    )
    op.create_index(
        "uq_tasks_taskproject_org_project_mode_no_department", "tasks_taskproject",
        ["organization_id", "project_name", "mode"], unique=True,
        postgresql_where=sa.text("department_id IS NULL"),
    )

    op.create_table(
        "tasks_taskrequest",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("recipient_department_id", sa.Uuid(), nullable=True),
        sa.Column("recipient_user_id", sa.Uuid(), nullable=True),
        sa.Column("recipient_employee_id", sa.Uuid(), nullable=True),
        sa.Column("decision_status", task_request_status, nullable=False, server_default="PENDING"),
        sa.Column("rejection_reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("decided_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("attachment", sa.String(1024), nullable=False, server_default=""),
        sa.Column("attachment_name", sa.String(255), nullable=False, server_default=""),
        sa.Column("attachment_size", sa.Integer(), nullable=True),
        sa.Column("response_content", sa.Text(), nullable=False, server_default=""),
        sa.Column("response_attachment", sa.String(1024), nullable=False, server_default=""),
        sa.Column("response_attachment_name", sa.String(255), nullable=False, server_default=""),
        sa.Column("response_attachment_size", sa.Integer(), nullable=True),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name="fk_tasks_taskrequest_org"),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="CASCADE", name="fk_tasks_taskrequest_task"),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_tasks_taskrequest_creator"),
        sa.ForeignKeyConstraint(
            ["recipient_department_id", "organization_id"],
            ["departments.id", "departments.organization_id"],
            name="fk_tasks_taskrequest_recipient_department_org",
        ),
        sa.ForeignKeyConstraint(["recipient_user_id"], ["users.id"], ondelete="SET NULL", name="fk_tasks_taskrequest_recipient_user"),
        sa.ForeignKeyConstraint(["recipient_employee_id"], ["employees.id"], ondelete="SET NULL", name="fk_tasks_taskrequest_recipient_employee"),
        sa.ForeignKeyConstraint(["decided_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_tasks_taskrequest_decider"),
        sa.PrimaryKeyConstraint("id", name="pk_tasks_taskrequest"),
    )
    op.create_index("ix_tasks_taskrequest_org_status", "tasks_taskrequest", ["organization_id", "decision_status"])
    op.create_index("ix_tasks_taskrequest_task", "tasks_taskrequest", ["task_id", "created_at"])

    op.create_table(
        "tasks_taskrequestround",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("task_request_id", sa.Uuid(), nullable=False),
        sa.Column("round_number", sa.Integer(), nullable=False),
        sa.Column("rework_content", sa.Text(), nullable=False),
        sa.Column("response_content", sa.Text(), nullable=False, server_default=""),
        sa.Column("responded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.ForeignKeyConstraint(["task_request_id"], ["tasks_taskrequest.id"], ondelete="CASCADE", name="fk_tasks_taskrequestround_request"),
        sa.PrimaryKeyConstraint("id", name="pk_tasks_taskrequestround"),
        sa.UniqueConstraint("task_request_id", "round_number", name="uq_tasks_taskrequestround_request_round"),
    )
    op.create_index("ix_tasks_taskrequestround_request", "tasks_taskrequestround", ["task_request_id", "round_number"])

    op.create_table(
        "tasks_taskrequestattachment",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("task_request_id", sa.Uuid(), nullable=False),
        sa.Column("round_id", sa.Uuid(), nullable=True),
        sa.Column("kind", task_request_attachment_kind, nullable=False, server_default="REQUEST"),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("content_type", sa.String(100), nullable=False, server_default="application/octet-stream"),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("uploaded_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
        sa.ForeignKeyConstraint(["task_request_id"], ["tasks_taskrequest.id"], ondelete="CASCADE", name="fk_tasks_taskrequestattachment_request"),
        sa.ForeignKeyConstraint(["round_id"], ["tasks_taskrequestround.id"], ondelete="CASCADE", name="fk_tasks_taskrequestattachment_round"),
        sa.ForeignKeyConstraint(["uploaded_by_user_id"], ["users.id"], ondelete="SET NULL", name="fk_tasks_taskrequestattachment_uploader"),
        sa.PrimaryKeyConstraint("id", name="pk_tasks_taskrequestattachment"),
    )
    op.create_index("ix_tasks_taskrequestattachment_request", "tasks_taskrequestattachment", ["task_request_id", "kind"])


def downgrade() -> None:
    op.drop_index("ix_tasks_taskrequestattachment_request", table_name="tasks_taskrequestattachment")
    op.drop_table("tasks_taskrequestattachment")
    op.drop_index("ix_tasks_taskrequestround_request", table_name="tasks_taskrequestround")
    op.drop_table("tasks_taskrequestround")
    op.drop_index("ix_tasks_taskrequest_task", table_name="tasks_taskrequest")
    op.drop_index("ix_tasks_taskrequest_org_status", table_name="tasks_taskrequest")
    op.drop_table("tasks_taskrequest")
    op.drop_index("ix_tasks_taskproject_org_mode", table_name="tasks_taskproject")
    op.drop_index("uq_tasks_taskproject_org_project_mode_no_department", table_name="tasks_taskproject")
    op.drop_index("uq_tasks_taskproject_org_project_mode_department", table_name="tasks_taskproject")
    op.drop_table("tasks_taskproject")
    op.drop_index("ix_tasks_department_request_status", table_name="tasks")
    op.drop_constraint("fk_tasks_department_request_recipient_employees", "tasks", type_="foreignkey")
    op.drop_constraint("fk_tasks_department_request_decider_users", "tasks", type_="foreignkey")
    op.drop_constraint("fk_tasks_assigned_to_admin_user_id_users", "tasks", type_="foreignkey")
    for column in (
        "last_activity", "task_creation_attachments", "department_request_decided_at",
        "department_request_recipient_employee_id", "department_request_decided_by_user_id",
        "department_request_status", "assigned_to_admin_user_id", "department",
    ):
        op.drop_column("tasks", column)
    sa.Enum(name="task_request_attachment_kind").drop(op.get_bind(), checkfirst=True)
    sa.Enum(name="task_request_status").drop(op.get_bind(), checkfirst=True)
    sa.Enum(name="task_project_mode").drop(op.get_bind(), checkfirst=True)
