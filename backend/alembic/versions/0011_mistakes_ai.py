"""Mistakes and analogs: task skills/cluster/origin/option notes/AI meta, mistakes, task reports, AI token usage

Revision ID: 0011
"""
import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"


def upgrade() -> None:
    op.add_column("tasks", sa.Column("skills", sa.JSON, nullable=False, server_default="[]"))
    op.add_column("tasks", sa.Column("cluster_id", sa.Uuid))
    op.create_index("ix_tasks_cluster_id", "tasks", ["cluster_id"])
    op.add_column("tasks", sa.Column("origin", sa.String(10), nullable=False, server_default="manual"))
    op.add_column("tasks", sa.Column("option_notes", sa.JSON, nullable=False, server_default="[]"))
    op.add_column("tasks", sa.Column("ai_meta", sa.JSON, nullable=False, server_default="{}"))

    op.alter_column("ai_requests", "user_id", existing_type=sa.Uuid, nullable=True)
    op.add_column("ai_requests", sa.Column("kind", sa.String(20), nullable=False, server_default="explain"))
    op.add_column("ai_requests", sa.Column("model", sa.String(80), nullable=False, server_default=""))
    op.add_column("ai_requests", sa.Column("prompt_tokens", sa.Integer, nullable=False, server_default="0"))
    op.add_column("ai_requests", sa.Column("completion_tokens", sa.Integer, nullable=False, server_default="0"))
    op.add_column("ai_requests", sa.Column("cost_micros", sa.Integer, nullable=False, server_default="0"))
    op.create_index("ix_ai_requests_created_at", "ai_requests", ["created_at"])

    op.create_table(
        "mistakes",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("task_id", sa.Uuid, sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("subject_id", sa.String(30), nullable=False),
        sa.Column("topic_id", sa.Uuid, sa.ForeignKey("topics.id", ondelete="SET NULL")),
        sa.Column("cluster_id", sa.Uuid),
        sa.Column("skills", sa.JSON, nullable=False),
        sa.Column("error_note", sa.String(500), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("wrong_count", sa.Integer, nullable=False),
        sa.Column("correct_streak", sa.Integer, nullable=False),
        sa.Column("last_wrong_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("next_review_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("user_id", "task_id"),
    )
    op.create_index("ix_mistakes_user_status", "mistakes", ["user_id", "status", "next_review_at"])

    op.create_table(
        "task_reports",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("task_id", sa.Uuid, sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("reason", sa.String(20), nullable=False),
        sa.Column("message", sa.String(1000), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_task_reports_user_id", "task_reports", ["user_id"])
    op.create_index("ix_task_reports_task_id", "task_reports", ["task_id"])
    op.create_index("ix_task_reports_status", "task_reports", ["status"])


def downgrade() -> None:
    op.drop_table("task_reports")
    op.drop_table("mistakes")
    op.drop_index("ix_ai_requests_created_at", "ai_requests")
    for c in ("cost_micros", "completion_tokens", "prompt_tokens", "model", "kind"):
        op.drop_column("ai_requests", c)
    op.execute("DELETE FROM ai_requests WHERE user_id IS NULL")
    op.alter_column("ai_requests", "user_id", existing_type=sa.Uuid, nullable=False)
    op.drop_index("ix_tasks_cluster_id", "tasks")
    for c in ("ai_meta", "option_notes", "origin", "cluster_id", "skills"):
        op.drop_column("tasks", c)
