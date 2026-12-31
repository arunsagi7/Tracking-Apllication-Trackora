"""Add encrypted candidate resume attachments."""

from alembic import op
import sqlalchemy as sa

revision = "a4b5c6d7e8f9"
down_revision = "f3a4b5c6d7e8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "talent_profile_attachments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("talent_profile_id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=False),
        sa.Column("uploaded_by_user_id", sa.Uuid(), nullable=True),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("filename", sa.String(length=255), nullable=False),
        sa.Column("content_type", sa.String(length=100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("object_key", sa.String(length=500), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["organization_id"], ["organizations.id"], name=op.f("fk_talent_profile_attachments_organization_id_organizations"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["talent_profile_id"], ["talent_profiles.id"], name=op.f("fk_talent_profile_attachments_talent_profile_id_talent_profiles"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["uploaded_by_user_id"], ["users.id"], name=op.f("fk_talent_profile_attachments_uploaded_by_user_id_users"), ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_talent_profile_attachments")),
        sa.UniqueConstraint("object_key", name=op.f("uq_talent_profile_attachments_object_key")),
    )
    op.create_index("ix_talent_profile_attachments_profile_org", "talent_profile_attachments", ["talent_profile_id", "organization_id"])


def downgrade() -> None:
    op.drop_index("ix_talent_profile_attachments_profile_org", table_name="talent_profile_attachments")
    op.drop_table("talent_profile_attachments")
