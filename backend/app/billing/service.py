"""Billing core: effective plan, checkout, applying provider results, renewals. Provider-agnostic."""
import calendar
import logging
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..db import SessionLocal, get_db
from ..deps import current_user
from ..i18n import t
from ..models import Payment, Subscription, User, now
from .plans import FREE, PLANS, Plan, get_plan
from .providers import Tx, get_provider

log = logging.getLogger("billing")

GRACE = timedelta(days=10)  # access kept while renewal retries are running
RETRY_DELAYS = (timedelta(days=1), timedelta(days=2), timedelta(days=4))  # after the last failure the plan ends
RENEW_AHEAD = timedelta(hours=1)
CHECKOUT_TTL = timedelta(hours=25)  # bePaid payment tokens live 24 h


def aware(d: datetime | None) -> datetime | None:
    return d if d is None or d.tzinfo else d.replace(tzinfo=timezone.utc)


def add_months(d: datetime, n: int = 1) -> datetime:
    m = d.month - 1 + n
    y, m = d.year + m // 12, m % 12 + 1
    return d.replace(year=y, month=m, day=min(d.day, calendar.monthrange(y, m)[1]))


def money(amount: int, currency: str) -> str:
    return f"{amount / 100:.2f} {currency}"


def effective_plan(sub: Subscription | None) -> Plan:
    if not sub:
        return FREE
    end = aware(sub.current_period_end)
    if end > now() or (sub.status == "past_due" and end + GRACE > now()):
        return get_plan(sub.plan)
    return FREE


async def get_subscription(db: AsyncSession, user_id: uuid.UUID, lock: bool = False) -> Subscription | None:
    stmt = select(Subscription).where(Subscription.user_id == user_id)
    return await db.scalar(stmt.with_for_update() if lock else stmt)


async def current_plan(db: AsyncSession, user: User) -> Plan:
    return effective_plan(await get_subscription(db, user.id))


def require_feature(feature: str):
    """Route dependency: `dependencies=[Depends(require_feature("api"))]` or `user = Depends(require_feature(...))`."""
    async def dep(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)) -> User:
        if not (await current_plan(db, user)).has(feature):
            raise HTTPException(402, t("plan_feature_required"))
        return user
    return dep


def ensure_limit(plan: Plan, key: str, used: int, adding: int = 1) -> None:
    """Raise 402 if `used + adding` exceeds the plan quota, e.g. ensure_limit(plan, "projects", count)."""
    if used + adding > plan.limit(key):
        raise HTTPException(402, t("plan_limit_reached", limit=plan.limit(key)))


def return_url(p: Payment) -> str:
    return f"{get_settings().public_url.rstrip('/')}/app/billing?payment={p.id}"


def notify_url(p: Payment) -> str:
    return f"{get_settings().public_url.rstrip('/')}/api/billing/webhook/{p.provider}"


def description(plan: Plan) -> str:
    return t("billing_description", app=get_settings().app_name, plan=plan.name)


async def contact_email(db: AsyncSession, user: User, payer_id: uuid.UUID | None = None) -> str:
    """Where billing emails go: the payer (a parent) if known, else the student, else the student's parent."""
    for uid in (payer_id, None, user.parent_id):
        u = user if uid is None else await db.get(User, uid)
        if u and u.email:
            return u.email
    return ""


async def start_checkout(db: AsyncSession, payer: User, student: User, plan: Plan, auto_renew: bool) -> tuple[Payment, str]:
    """`payer` pays (and owns the saved card), `student` gets the plan; they are the same person or parent and child."""
    provider = get_provider()
    if not provider:
        raise HTTPException(503, t("billing_disabled"))
    sub = await get_subscription(db, student.id)
    if sub and sub.auto_renew and effective_plan(sub).id == plan.id:
        raise HTTPException(409, t("already_subscribed"))
    p = Payment(
        user_id=student.id, payer_id=payer.id, provider=provider.name, plan=plan.id,
        kind="subscription" if auto_renew else "one_time", amount=plan.price, currency=plan.currency,
    )
    db.add(p)
    await db.commit()
    try:
        return p, await provider.checkout(
            p, email=await contact_email(db, payer), lang="ru", save_card=auto_renew, return_url=return_url(p),
            notify_url=notify_url(p), description=description(plan),
        )
    except Exception:
        log.exception("checkout failed payment=%s", p.id)
        p.status, p.message = "failed", "checkout_error"
        await db.commit()
        raise HTTPException(502, t("payment_provider_error"))


async def apply_tx(db: AsyncSession, tx: Tx) -> Payment | None:
    """Apply a verified provider result. Idempotent: safe to call for every webhook/poll/retry."""
    from ..tasks import email as email_tasks

    try:
        pid = uuid.UUID(str(tx.payment_id))
    except ValueError:
        return None
    p = await db.scalar(select(Payment).where(Payment.id == pid).with_for_update())
    if not p or p.status == "succeeded" or tx.status == "pending":
        return p
    p.provider_uid = tx.uid or p.provider_uid
    if tx.status == "succeeded" and (tx.amount != p.amount or tx.currency != p.currency):
        log.error("amount mismatch payment=%s expected=%s %s got=%s %s — needs manual review",
                  p.id, p.amount, p.currency, tx.amount, tx.currency)
        p.status, p.message = "failed", "amount_mismatch"
        await db.commit()
        return p
    if tx.status == "failed":
        if p.status == "pending":
            p.status, p.message = "failed", tx.message
            if p.kind == "renewal" and p.user_id:
                await _renewal_failed(db, p)
        await db.commit()
        return p

    t0 = now()
    if p.user_id:
        sub = await get_subscription(db, p.user_id, lock=True)
        if sub is None:
            sub = Subscription(user_id=p.user_id, plan=p.plan, current_period_end=t0, status="active", auto_renew=False,
                               renew_attempts=0, card_last4="", card_brand="", provider=p.provider)
            db.add(sub)
        continuing = effective_plan(sub).id == p.plan and sub.plan == p.plan
        start = aware(sub.current_period_end) if continuing else t0
        if p.kind == "subscription" and tx.card_token:
            sub.card_token, sub.card_last4, sub.card_brand, sub.auto_renew = tx.card_token, tx.card_last4, tx.card_brand, True
            sub.payer_id = p.payer_id if p.payer_id != p.user_id else None
        elif p.kind == "subscription":
            log.warning("payment=%s: provider returned no card token, auto-renewal is off", p.id)
        elif p.kind == "one_time" and not continuing:
            sub.auto_renew = False  # never charge a saved card for a plan the user did not subscribe to
        sub.plan, sub.provider, sub.status = p.plan, p.provider, "active"
        sub.current_period_end, sub.renew_attempts, sub.next_retry_at = add_months(start), 0, None
        p.period_end = sub.current_period_end
        await email_tasks.payment_succeeded.defer(db, payment_id=str(p.id))
    p.status, p.paid_at, p.message = "succeeded", t0, ""
    p.card_last4 = tx.card_last4 or p.card_last4
    await db.commit()
    log.info("payment succeeded payment=%s user=%s plan=%s kind=%s", p.id, p.user_id, p.plan, p.kind)
    return p


async def _renewal_failed(db: AsyncSession, p: Payment) -> None:
    from ..tasks import email as email_tasks

    sub = await get_subscription(db, p.user_id, lock=True)
    if not sub:
        return
    sub.renew_attempts += 1
    final = sub.renew_attempts > len(RETRY_DELAYS)
    if final:
        sub.status, sub.auto_renew, sub.next_retry_at = "canceled", False, None
    else:
        sub.status, sub.next_retry_at = "past_due", now() + RETRY_DELAYS[sub.renew_attempts - 1]
    log.warning("renewal failed sub=%s attempt=%d final=%s: %s", sub.id, sub.renew_attempts, final, p.message)
    await email_tasks.renewal_failed.defer(db, payment_id=str(p.id), final=final)


def renewal_due(sub: Subscription | None) -> bool:
    return bool(
        sub and sub.auto_renew and sub.card_token and sub.status in ("active", "past_due")
        and aware(sub.current_period_end) <= now() + RENEW_AHEAD
        and (sub.next_retry_at is None or aware(sub.next_retry_at) <= now())
    )


def renewal_key(sub: Subscription) -> str:
    return f"renew:{sub.id}:{aware(sub.current_period_end).isoformat()}:{sub.renew_attempts}"


async def renew(sub_id: uuid.UUID) -> None:
    """Charge the saved card for the next period. Safe to run repeatedly (at-least-once jobs)."""
    async with SessionLocal() as db:
        sub = await db.get(Subscription, sub_id)
        if not renewal_due(sub):
            return
        user = await db.get(User, sub.user_id)
        plan = PLANS.get(sub.plan)
        if not user or not user.is_active or not plan or plan.is_free:
            sub.auto_renew = False
            await db.commit()
            return
        key = renewal_key(sub)
        p = await db.scalar(select(Payment).where(Payment.idempotency_key == key))
        if p is None:
            p = Payment(user_id=user.id, payer_id=sub.payer_id or user.id, provider=sub.provider, plan=plan.id,
                        kind="renewal", amount=plan.price, currency=plan.currency, idempotency_key=key)
            db.add(p)
            await db.commit()
        if p.status != "pending":
            return
        provider = get_provider(p.provider)
        if not provider:
            raise RuntimeError(f"payment provider {p.provider!r} is not available")
        tx = await provider.fetch(p)  # a previous attempt may have charged already
        if tx is None:
            tx = await provider.charge(p, token=sub.card_token, email=await contact_email(db, user, sub.payer_id),
                                       notify_url=notify_url(p), description=description(plan))
        tx.payment_id = tx.payment_id or str(p.id)
        await apply_tx(db, tx)
        if tx.status == "pending":
            raise RuntimeError(f"payment {p.id} is still pending at the provider")  # retried by the queue


async def refresh_payment(db: AsyncSession, p: Payment) -> Payment:
    """Ask the provider about a pending payment (customer came back before the webhook, or webhook was lost)."""
    provider = get_provider(p.provider)
    if p.status != "pending" or not provider:
        return p
    try:
        tx = await provider.fetch(p)
    except Exception:
        log.exception("fetch failed payment=%s", p.id)
        return p
    if tx:
        tx.payment_id = str(p.id)
        await apply_tx(db, tx)
        await db.refresh(p)
    return p


async def expire_stale_payments(db: AsyncSession) -> int:
    """Pending payments the provider never finished (abandoned page, lost webhook, stuck 3-D Secure)."""
    stale = (await db.scalars(
        select(Payment).where(Payment.status == "pending", Payment.created_at < now() - CHECKOUT_TTL).limit(100)
    )).all()
    for p in stale:
        await refresh_payment(db, p)
        if p.status == "pending":
            await apply_tx(db, Tx(payment_id=str(p.id), status="failed", amount=p.amount, currency=p.currency, message="expired"))
    return len(stale)
