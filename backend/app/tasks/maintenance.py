from datetime import timedelta

from sqlalchemy import delete

from ..config import get_settings
from ..db import SessionLocal
from ..models import Job, RefreshToken, UserActivity, now
from ..queue import default


@default.task(name="maintenance.cleanup", every=timedelta(hours=1), max_attempts=3)
async def cleanup() -> None:
    s = get_settings()
    async with SessionLocal() as db:
        await db.execute(delete(Job).where(Job.status == "done", Job.finished_at < now() - timedelta(days=s.jobs_keep_days)))
        await db.execute(delete(Job).where(Job.status == "failed", Job.finished_at < now() - timedelta(days=s.failed_jobs_keep_days)))
        await db.execute(delete(RefreshToken).where(RefreshToken.expires_at < now()))
        await db.execute(delete(UserActivity).where(UserActivity.day < (now() - timedelta(days=s.activity_keep_days)).date()))
        await db.commit()
