"""user interface/email language

Revision ID: 0005
"""
import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade() -> None:
    op.add_column("users", sa.Column("locale", sa.String(5), nullable=False, server_default="ru"))


def downgrade() -> None:
    op.drop_column("users", "locale")
