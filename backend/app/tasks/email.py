import uuid

from sqlalchemy import select

from .. import mail
from ..billing.plans import get_plan
from ..config import get_settings
from ..db import SessionLocal
from ..i18n import t
from ..models import Payment, Subscription, User
from ..queue import Queue
from ..security import create_email_change_token, create_email_token, create_reset_token

emails = Queue("emails", max_attempts=8, timeout=60, retry_delay=30)


@emails.task(name="email.verification")
async def send_verification(user_id: str) -> None:
    async with SessionLocal() as db:
        user = await db.get(User, uuid.UUID(user_id))
    if user and user.email and user.is_active and user.password_hash and not user.email_verified:
        await mail.send_verification(user.email, create_email_token(str(user.id)), user.locale)


@emails.task(name="email.password_reset")
async def send_password_reset(user_id: str) -> None:
    async with SessionLocal() as db:
        user = await db.get(User, uuid.UUID(user_id))
    if user and user.email and user.is_active and user.email_verified:
        await mail.send_password_reset(user.email, create_reset_token(str(user.id), user.password_hash), user.locale)


@emails.task(name="email.email_change")
async def send_email_change(user_id: str, new_email: str) -> None:
    async with SessionLocal() as db:
        user = await db.get(User, uuid.UUID(user_id))
    if user and user.is_active and user.email and user.email != new_email:
        await mail.send_email_change(new_email, create_email_change_token(str(user.id), user.email, new_email), user.locale)


@emails.task(name="email.email_changed")
async def send_email_changed(old_email: str, new_email: str, lang: str) -> None:
    await mail.send_email_changed(old_email, new_email, lang)


def _date(d) -> str:
    return d.strftime("%d.%m.%Y") if d else ""


async def _billing_mail(to: str, key: str, **kw) -> None:
    s = get_settings()
    link = f"{s.public_url.rstrip('/')}/app/billing"
    kw = {"app": s.app_name, "link": link, **kw}
    if to:
        await mail.send_text(to, t(f"{key}_subject", **kw), t(f"{key}_body", **kw))


@emails.task(name="email.payment_succeeded")
async def payment_succeeded(payment_id: str) -> None:
    from ..billing.service import contact_email, money

    async with SessionLocal() as db:
        p = await db.get(Payment, uuid.UUID(payment_id))
        user = await db.get(User, p.user_id) if p and p.user_id else None
        sub = await db.scalar(select(Subscription).where(Subscription.user_id == user.id)) if user else None
        to = await contact_email(db, user, p.payer_id) if user else ""
    if not user or not p:
        return
    renew = t("email_renew_auto" if sub and sub.auto_renew else "email_renew_manual", date=_date(p.period_end))
    await _billing_mail(to, "email_payment", plan=get_plan(p.plan).name, amount=money(p.amount, p.currency),
                        date=_date(p.period_end), renew=renew)


@emails.task(name="email.renewal_failed")
async def renewal_failed(payment_id: str, final: bool) -> None:
    from ..billing.service import contact_email, money

    async with SessionLocal() as db:
        p = await db.get(Payment, uuid.UUID(payment_id))
        user = await db.get(User, p.user_id) if p and p.user_id else None
        sub = await db.scalar(select(Subscription).where(Subscription.user_id == user.id)) if user else None
        to = await contact_email(db, user, sub.payer_id) if user and sub else ""
    if not user or not p or not sub:
        return
    await _billing_mail(to, "email_sub_ended" if final else "email_renew_failed", plan=get_plan(p.plan).name,
                        amount=money(p.amount, p.currency), date=_date(sub.next_retry_at), reason=p.message or "—")


@emails.task(name="email.subscription_expiring")
async def subscription_expiring(subscription_id: str) -> None:
    from ..billing.service import contact_email

    async with SessionLocal() as db:
        sub = await db.get(Subscription, uuid.UUID(subscription_id))
        user = await db.get(User, sub.user_id) if sub else None
        to = await contact_email(db, user, sub.payer_id) if user else ""
    if user and sub and not sub.auto_renew:
        await _billing_mail(to, "email_expiring", plan=get_plan(sub.plan).name, date=_date(sub.current_period_end))
