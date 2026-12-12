"""Product and revenue metrics for the admin dashboard. Money is in minor units of BILLING_CURRENCY.

Current MRR = monthly price of every subscription that grants a paid plan right now (incl. renewal grace period).
History (series, churn base) is rebuilt from succeeded payments: a user is paying at moment T
if some payment covers T (paid_at <= T < period_end); MRR at T = sum of those payments.
"""
import uuid
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import distinct, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .activity import today
from .billing.service import aware, effective_plan
from .config import get_settings
from .models import Payment, Subscription, User, UserActivity, now
from .schemas import AdminMetricsOut, MetricsPoint, PlanMetrics

WINDOW = 30


async def _active_since(db: AsyncSession, since: date) -> int:
    return await db.scalar(select(func.count(distinct(UserActivity.user_id))).where(UserActivity.day >= since)) or 0


def _paying_at(payments, t: datetime) -> dict[uuid.UUID, int]:
    out: dict[uuid.UUID, int] = {}
    for user_id, amount, paid_at, period_end in payments:  # ordered by paid_at: the latest covering payment wins
        if aware(paid_at) <= t < aware(period_end):
            out[user_id] = amount
    return out


async def compute(db: AsyncSession) -> AdminMetricsOut:
    t0, d0 = now(), today()
    start = t0 - timedelta(days=WINDOW)
    first_day = d0 - timedelta(days=WINDOW - 1)

    current: dict[uuid.UUID, int] = {}
    plans: dict[str, PlanMetrics] = {}
    for sub in (await db.scalars(select(Subscription))).all():
        plan = effective_plan(sub)
        if plan.is_free:
            continue
        current[sub.user_id] = plan.price
        pm = plans.setdefault(plan.id, PlanMetrics(plan=plan.id, count=0, mrr=0))
        pm.count, pm.mrr = pm.count + 1, pm.mrr + plan.price

    payments = (await db.execute(
        select(Payment.user_id, Payment.amount, Payment.paid_at, Payment.period_end)
        .where(Payment.status == "succeeded", Payment.user_id.is_not(None), Payment.paid_at.is_not(None),
               Payment.period_end > start - timedelta(days=1))
        .order_by(Payment.paid_at)
    )).all()
    before = _paying_at(payments, start)
    churned = before.keys() - current.keys()
    mrr, mrr_before = sum(current.values()), sum(before.values())

    dau_by_day = {
        (d if isinstance(d, date) else date.fromisoformat(d)).isoformat(): n
        for d, n in (await db.execute(
            select(UserActivity.day, func.count()).where(UserActivity.day >= first_day).group_by(UserActivity.day)
        )).all()
    }
    series = []
    for i in range(WINDOW - 1, -1, -1):
        d = d0 - timedelta(days=i)
        paying = current if i == 0 else _paying_at(payments, datetime.combine(d, time.max, timezone.utc))
        series.append(MetricsPoint(date=d.isoformat(), dau=dau_by_day.get(d.isoformat(), 0),
                                   paying=len(paying), mrr=sum(paying.values())))

    users = await db.scalar(select(func.count()).select_from(User)) or 0
    dau, mau = await _active_since(db, d0), await _active_since(db, first_day)
    revenue = await db.scalar(
        select(func.coalesce(func.sum(Payment.amount), 0)).where(Payment.status == "succeeded", Payment.paid_at >= start)
    ) or 0
    return AdminMetricsOut(
        currency=get_settings().billing_currency, window_days=WINDOW,
        dau=dau, wau=await _active_since(db, d0 - timedelta(days=6)), mau=mau,
        stickiness=dau / mau if mau else 0.0,
        users=users, paying=len(current), conversion=len(current) / users if users else 0.0,
        mrr=mrr, arr=mrr * 12, arpu=mrr // len(current) if current else 0, revenue=revenue,
        new_paying=len(current.keys() - before.keys()), churned=len(churned),
        churn_rate=len(churned) / len(before) if before else 0.0,
        mrr_churn_rate=sum(before[u] for u in churned) / mrr_before if mrr_before else 0.0,
        plans=sorted(plans.values(), key=lambda p: -p.mrr), series=series,
    )
