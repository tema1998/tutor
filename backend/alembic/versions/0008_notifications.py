"""in-app notifications, notification preferences, changelog

Revision ID: 0008
"""
import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"


def upgrade() -> None:
    op.create_table(
        "notifications",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False, server_default="system"),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("body", sa.String(1000), nullable=False, server_default=""),
        sa.Column("link", sa.String(300), nullable=False, server_default=""),
        sa.Column("ref", sa.String(80)),
        sa.Column("read_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", "ref", name="uq_notifications_ref"),
    )
    op.create_index("ix_notifications_feed", "notifications", ["user_id", "created_at"])
    op.create_index(
        "ix_notifications_unread", "notifications", ["user_id"], postgresql_where=sa.text("read_at IS NULL"),
    )
    op.create_table(
        "notification_prefs",
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("product_inapp", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("product_email", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("changelog_seen_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "changelog",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("tag", sa.String(20), nullable=False, server_default="new"),
        sa.Column("title_ru", sa.String(200), nullable=False),
        sa.Column("title_en", sa.String(200), nullable=False, server_default=""),
        sa.Column("body_ru", sa.Text, nullable=False, server_default=""),
        sa.Column("body_en", sa.Text, nullable=False, server_default=""),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_changelog_published_at", "changelog", ["published_at"])


def downgrade() -> None:
    op.drop_table("changelog")
    op.drop_table("notification_prefs")
    op.drop_index("ix_notifications_unread", table_name="notifications")
    op.drop_table("notifications")
