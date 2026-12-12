import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .. import metrics, storage
from ..config import get_settings
from ..db import get_db
from ..deps import require_admin
from ..i18n import t
from ..models import Feedback, Job, Payment, RefreshToken, Subscription, User, now
from .users import detach_billing
from ..ratelimit import rate_limit
from ..schemas import JobListOut, JobOut, JobQueueStats, JobStatsOut, FeedbackListOut, FeedbackOut, FeedbackPatch, AdminMetricsOut, AdminStatsOut, AdminUserOut, AdminUserPatch, AdminUsersOut, admin_user_out

router = APIRouter(
    prefix="/admin", tags=["admin"], dependencies=[Depends(require_admin), Depends(rate_limit(120))]
)


def _cutoff(days: int) -> datetime:
    return datetime.now(timezone.utc) - timedelta(days=days)


@router.get("/stats", response_model=AdminStatsOut)
async def stats(db: AsyncSession = Depends(get_db)):
    async def count(*where) -> int:
        return await db.scalar(select(func.count()).select_from(User).where(*where)) or 0

    since = _cutoff(14).replace(hour=0, minute=0, second=0, microsecond=0)
    created = (await db.scalars(select(User.created_at).where(User.created_at >= since))).all()
    per_day: dict[str, int] = {}
    for c in created:
        k = (c if c.tzinfo else c.replace(tzinfo=timezone.utc)).date().isoformat()
        per_day[k] = per_day.get(k, 0) + 1
    today = datetime.now(timezone.utc).date()
    signups = [
        {"date": d.isoformat(), "count": per_day.get(d.isoformat(), 0)}
        for d in (today - timedelta(days=i) for i in range(13, -1, -1))
    ]
    currency = get_settings().billing_currency
    paying = await db.scalar(select(func.count()).select_from(Subscription).where(Subscription.current_period_end > now())) or 0
    revenue = await db.scalar(select(func.coalesce(func.sum(Payment.amount), 0)).where(
        Payment.status == "succeeded", Payment.currency == currency, Payment.paid_at >= _cutoff(30),
    )) or 0
    return AdminStatsOut(
        total=await count(), verified=await count(User.email_verified.is_(True)),
        active=await count(User.is_active.is_(True)), admins=await count(User.is_admin.is_(True)),
        new_7d=await count(User.created_at >= _cutoff(7)), new_30d=await count(User.created_at >= _cutoff(30)),
        active_7d=await count(User.last_login_at >= _cutoff(7)), signups=signups,
        paying=paying, revenue_30d=revenue, currency=currency,
    )


@router.get("/metrics", response_model=AdminMetricsOut)
async def get_metrics(db: AsyncSession = Depends(get_db)):
    return await metrics.compute(db)


@router.get("/users", response_model=AdminUsersOut)
async def list_users(
    q: str = Query("", max_length=100), limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(User)
    if q.strip():
        like = f"%{q.strip().lower().replace('%', '').replace('_', '')}%"
        stmt = stmt.where(or_(func.lower(User.email).like(like), func.lower(User.full_name).like(like)))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = (await db.scalars(stmt.order_by(User.created_at.desc()).limit(limit).offset(offset))).all()
    return AdminUsersOut(items=[admin_user_out(u) for u in rows], total=total)


async def _target(uid: uuid.UUID, me: User, db: AsyncSession) -> User:
    if uid == me.id:
        raise HTTPException(400, t("cannot_modify_self"))
    user = await db.get(User, uid)
    if not user:
        raise HTTPException(404, t("user_not_found"))
    return user


@router.patch("/users/{uid}", response_model=AdminUserOut)
async def update_user(
    uid: uuid.UUID, data: AdminUserPatch, me: User = Depends(require_admin), db: AsyncSession = Depends(get_db)
):
    user = await _target(uid, me, db)
    if data.is_active is not None:
        user.is_active = data.is_active
        if not data.is_active:
            await db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id).values(revoked=True))
    if data.is_admin is not None:
        user.is_admin = data.is_admin
    await db.commit()
    return admin_user_out(user)


@router.delete("/users/{uid}", status_code=204)
async def delete_user(uid: uuid.UUID, me: User = Depends(require_admin), db: AsyncSession = Depends(get_db)):
    user = await _target(uid, me, db)
    await db.execute(delete(RefreshToken).where(RefreshToken.user_id == user.id))
    await db.execute(delete(Feedback).where(Feedback.user_id == user.id))
    await detach_billing(db, user.id)
    await db.delete(user)
    await db.commit()
    await storage.delete(f"avatars/{user.id}")


@router.get("/feedback", response_model=FeedbackListOut)
async def list_feedback(
    status: str = Query("", pattern="^(new|in_progress|done)?$"), limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0), db: AsyncSession = Depends(get_db),
):
    stmt = select(Feedback)
    if status:
        stmt = stmt.where(Feedback.status == status)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    new = await db.scalar(select(func.count()).select_from(Feedback).where(Feedback.status == "new")) or 0
    rows = (await db.scalars(stmt.order_by(Feedback.created_at.desc()).limit(limit).offset(offset))).all()
    return FeedbackListOut(items=[FeedbackOut.model_validate(r) for r in rows], total=total, new=new)


@router.patch("/feedback/{fid}", response_model=FeedbackOut)
async def update_feedback(fid: uuid.UUID, data: FeedbackPatch, db: AsyncSession = Depends(get_db)):
    fb = await db.get(Feedback, fid)
    if not fb:
        raise HTTPException(404, t("feedback_not_found"))
    if data.status is not None:
        fb.status = data.status
    if data.note is not None:
        fb.note = data.note
    await db.commit()
    return fb


@router.delete("/feedback/{fid}", status_code=204)
async def delete_feedback(fid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    fb = await db.get(Feedback, fid)
    if not fb:
        raise HTTPException(404, t("feedback_not_found"))
    await db.delete(fb)
    await db.commit()


@router.get("/jobs/stats", response_model=JobStatsOut)
async def job_stats(db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Job.queue, Job.status, func.count()).group_by(Job.queue, Job.status))).all()
    queues: dict[str, JobQueueStats] = {}
    for q, st, n in rows:
        setattr(queues.setdefault(q, JobQueueStats(queue=q)), st, n)
    oldest = await db.scalar(select(func.min(Job.run_at)).where(Job.status == "queued", Job.run_at <= now()))
    wait = int((now() - (oldest if oldest.tzinfo else oldest.replace(tzinfo=timezone.utc))).total_seconds()) if oldest else 0
    return JobStatsOut(queues=sorted(queues.values(), key=lambda x: x.queue), oldest_wait_seconds=wait)


@router.get("/jobs", response_model=JobListOut)
async def list_jobs(
    status: str = Query("", pattern="^(queued|running|done|failed)?$"), queue: str = Query("", max_length=50),
    limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0), db: AsyncSession = Depends(get_db),
):
    stmt = select(Job)
    if status:
        stmt = stmt.where(Job.status == status)
    if queue:
        stmt = stmt.where(Job.queue == queue)
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = (await db.scalars(stmt.order_by(Job.created_at.desc()).limit(limit).offset(offset))).all()
    return JobListOut(items=[JobOut.model_validate(r) for r in rows], total=total)


@router.post("/jobs/{jid}/retry", response_model=JobOut)
async def retry_job(jid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    job = await db.get(Job, jid)
    if not job:
        raise HTTPException(404, t("job_not_found"))
    if job.status not in ("failed", "queued"):
        raise HTTPException(400, t("job_retry_invalid"))
    job.status, job.attempts, job.run_at, job.finished_at = "queued", 0, now(), None
    await db.commit()
    return job


@router.delete("/jobs/{jid}", status_code=204)
async def delete_job(jid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    job = await db.get(Job, jid)
    if not job:
        raise HTTPException(404, t("job_not_found"))
    if job.status == "running":
        raise HTTPException(400, t("job_delete_running"))
    await db.delete(job)
    await db.commit()
