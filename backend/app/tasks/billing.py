import uuid
from datetime import timedelta

from sqlalchemy import select

from ..billing import service
from ..config import get_settings
from ..db import SessionLocal
from ..models import Subscription, now
from ..queue import Queue
from . import email as email_tasks

billing = Queue("billing", max_attempts=10, timeout=120, retry_delay=60)


@billing.task(name="billing.renew")
async def renew(subscription_id: str) -> None:
    await service.renew(uuid.UUID(subscription_id))


@billing.task(name="billing.scan", every=timedelta(minutes=10), max_attempts=3)
async def scan() -> None:
    """Queue due renewals and expiry reminders, close abandoned payments, mark ended subscriptions."""
    t0 = now()
    async with SessionLocal() as db:
        due = (await db.scalars(select(Subscription).where(
            Subscription.auto_renew.is_(True), Subscription.status.in_(("active", "past_due")),
            Subscription.current_period_end <= t0 + service.RENEW_AHEAD,
        ))).all()
        for sub in due:
            if service.renewal_due(sub):
                await renew.defer(db, subscription_id=str(sub.id), dedup_key=service.renewal_key(sub))

        remind_until = t0 + timedelta(days=get_settings().billing_reminder_days)
        expiring = (await db.scalars(select(Subscription).where(
            Subscription.auto_renew.is_(False), Subscription.status == "active",
            Subscription.current_period_end > t0, Subscription.current_period_end <= remind_until,
        ))).all()
        for sub in expiring:
            await email_tasks.subscription_expiring.defer(
                db, subscription_id=str(sub.id),
                dedup_key=f"remind:{sub.id}:{service.aware(sub.current_period_end).isoformat()}",
            )

        ended = (await db.scalars(select(Subscription).where(
            Subscription.status.in_(("active", "past_due")), Subscription.auto_renew.is_(False),
            Subscription.current_period_end <= t0,
        ))).all()
        for sub in ended:
            sub.status = "expired"
        await db.commit()

        await service.expire_stale_payments(db)
