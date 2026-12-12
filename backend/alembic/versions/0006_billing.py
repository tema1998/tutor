"""billing: subscriptions and payments

Revision ID: 0006
"""
import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade() -> None:
    op.create_table(
        "subscriptions",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("plan", sa.String(30), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, index=True),
        sa.Column("current_period_end", sa.DateTime(timezone=True), nullable=False, index=True),
        sa.Column("auto_renew", sa.Boolean, nullable=False),
        sa.Column("provider", sa.String(20), nullable=False),
        sa.Column("card_token", sa.String(255)),
        sa.Column("card_last4", sa.String(4), nullable=False),
        sa.Column("card_brand", sa.String(20), nullable=False),
        sa.Column("renew_attempts", sa.Integer, nullable=False),
        sa.Column("next_retry_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "payments",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id", ondelete="SET NULL"), index=True),
        sa.Column("provider", sa.String(20), nullable=False),
        sa.Column("plan", sa.String(30), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("amount", sa.Integer, nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("status", sa.String(20), nullable=False, index=True),
        sa.Column("provider_uid", sa.String(100), index=True),
        sa.Column("idempotency_key", sa.String(200), unique=True),
        sa.Column("message", sa.String(255), nullable=False),
        sa.Column("card_last4", sa.String(4), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, index=True),
        sa.Column("paid_at", sa.DateTime(timezone=True)),
        sa.Column("period_end", sa.DateTime(timezone=True)),
    )


def downgrade() -> None:
    op.drop_table("payments")
    op.drop_table("subscriptions")
