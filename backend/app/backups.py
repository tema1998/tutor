import asyncio
import logging
import os
import subprocess
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from sqlalchemy import select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession

from . import storage
from .config import get_settings
from .db import SessionLocal, engine
from .models import BackupRun, BackupSchedule, now

log = logging.getLogger("backups")
MINSK = timezone(timedelta(hours=3))
POLL_SECONDS = 5


def available() -> bool:
    return (
        engine.dialect.name == "postgresql" and storage.enabled()
        and get_settings().b2_endpoint_url.startswith("https://")
    )


def utc(value: datetime) -> datetime:
    return value.astimezone(timezone.utc) if value.tzinfo else value.replace(tzinfo=timezone.utc)


def next_occurrence(schedule: BackupSchedule, after: datetime) -> datetime | None:
    if not schedule.enabled:
        return None
    local = utc(after).astimezone(MINSK)
    at = time.fromisoformat(schedule.time)
    for i in range(8):
        day = local.date() + timedelta(days=i)
        if schedule.frequency == "daily" or day.isoweekday() in schedule.weekdays:
            candidate = datetime.combine(day, at, MINSK)
            if candidate > local:
                return utc(candidate)
    return None


async def schedule_due(db: AsyncSession, at: datetime) -> None:
    schedule = await db.scalar(select(BackupSchedule).where(
        BackupSchedule.id == 1, BackupSchedule.enabled.is_(True), BackupSchedule.next_run_at <= at,
    ).with_for_update())
    if schedule:
        db.add(BackupRun(source="scheduled", scheduled_for=schedule.next_run_at, requested_at=at))
        schedule.next_run_at = next_occurrence(schedule, at)
        await db.commit()


class BackupError(Exception):
    pass


def backup_to_b2(key: str) -> int:
    if not available():
        raise BackupError("backup_unavailable")
    database = make_url(get_settings().database_url)
    env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT") if k in os.environ}
    env.update(
        PGHOST=database.host or "",
        PGPORT=str(database.port or 5432),
        PGDATABASE=database.database or "",
        PGUSER=database.username or "",
        PGPASSWORD=database.password or "",
        PGCONNECT_TIMEOUT="15",
    )
    sslmode = database.query.get("sslmode") or database.query.get("ssl")
    if isinstance(sslmode, str):
        env["PGSSLMODE"] = sslmode
    with TemporaryDirectory(prefix="skillio-backup-") as directory:
        path = Path(directory) / "database.dump"
        try:
            subprocess.run(
                ["pg_dump", "--format=custom", "--no-password", "--file", str(path)],
                env=env, check=True, timeout=3600, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            size = path.stat().st_size
            if not size:
                raise BackupError("backup_dump_failed")
        except FileNotFoundError as exc:
            raise BackupError("backup_dump_unavailable") from exc
        except (OSError, subprocess.SubprocessError) as exc:
            log.warning("pg_dump failed: %s (exit=%s)", type(exc).__name__, getattr(exc, "returncode", None))
            raise BackupError("backup_dump_failed") from exc
        try:
            storage.upload_backup(key, path)
        except Exception as exc:
            log.warning("B2 backup upload failed: %s", type(exc).__name__)
            raise BackupError("backup_upload_failed") from exc
        return size


async def run_next(db: AsyncSession) -> None:
    await db.execute(update(BackupRun).where(BackupRun.status == "running").values(
        status="failed", finished_at=now(), error="backup_interrupted",
    ))
    run = await db.scalar(select(BackupRun).where(BackupRun.status == "queued")
                          .order_by(BackupRun.requested_at, BackupRun.id).limit(1))
    if run is None:
        await db.commit()
        return
    run.status, run.started_at = "running", now()
    key = f"database-backups/{utc(run.requested_at):%Y-%m-%d}/{run.id}.dump"
    await db.commit()
    try:
        run.size_bytes = await asyncio.to_thread(backup_to_b2, key)
    except BackupError as exc:
        run.status, run.error = "failed", str(exc)
    except Exception as exc:
        log.error("Unexpected backup failure: %s", type(exc).__name__)
        run.status, run.error = "failed", "backup_failed"
    else:
        run.status, run.object_key = "succeeded", key
    run.finished_at = now()
    await db.commit()


async def process_next() -> None:
    async with engine.begin() as connection:
        # The transaction releases the cluster-wide lock even if the worker dies.
        if await connection.scalar(text("SELECT pg_try_advisory_xact_lock(603814182456112234)")):
            async with SessionLocal() as db:
                await run_next(db)


async def run_worker(stopping: asyncio.Event) -> None:
    while not stopping.is_set():
        try:
            async with SessionLocal() as db:
                await schedule_due(db, now())
            await process_next()
        except Exception:
            log.exception("Database backup worker cycle failed")
        try:
            await asyncio.wait_for(stopping.wait(), timeout=POLL_SECONDS)
        except asyncio.TimeoutError:
            pass
