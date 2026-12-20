"""Persist the database backup schedule and execution history."""
import sqlalchemy as sa
from alembic import op

revision = "0015"
down_revision = "0014"


def upgrade() -> None:
    schedule = op.create_table(
        "backup_schedule",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("frequency", sa.String(6), nullable=False),
        sa.Column("weekdays", sa.JSON(), nullable=False),
        sa.Column("time", sa.String(5), nullable=False),
        sa.Column("next_run_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("id = 1", name="ck_backup_schedule_singleton"),
    )
    op.bulk_insert(schedule, [{"id": 1, "enabled": False, "frequency": "daily", "weekdays": [], "time": "03:00"}])
    op.create_table(
        "backup_runs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("source", sa.String(9), nullable=False),
        sa.Column("status", sa.String(9), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("scheduled_for", sa.DateTime(timezone=True), unique=True),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.Column("object_key", sa.String(180)),
        sa.Column("size_bytes", sa.BigInteger()),
        sa.Column("error", sa.String(32)),
    )
    op.create_index("ix_backup_runs_requested_at", "backup_runs", ["requested_at"])
    op.create_index("ix_backup_runs_started_at", "backup_runs", ["started_at"])
    op.create_index("ix_backup_runs_status_finished_at", "backup_runs", ["status", "finished_at"])


def downgrade() -> None:
    op.drop_table("backup_runs")
    op.drop_table("backup_schedule")
