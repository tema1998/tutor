"""Keep only physics active while the product focuses on it; other subjects stay manageable in admin

Revision ID: 0010
"""
import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"

subjects = sa.table("subjects", sa.column("id", sa.String), sa.column("is_active", sa.Boolean))


def upgrade() -> None:
    op.execute(subjects.update().values(is_active=subjects.c.id == "physics"))


def downgrade() -> None:
    op.execute(subjects.update().values(is_active=True))
