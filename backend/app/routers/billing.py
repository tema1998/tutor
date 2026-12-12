import html
import uuid
from urllib.parse import parse_qs

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..billing import service
from ..billing.plans import PLANS, get_plan
from ..billing.providers import get_provider
from ..billing.providers.fake import Fake
from ..config import get_settings
from ..db import get_db
from ..deps import current_user, own_student
from ..i18n import t
from ..models import Payment, User
from ..ratelimit import rate_limit
from ..schemas import BillingOut, CheckoutIn, CheckoutOut, PaymentOut, PlanOut, SubscriptionOut, plan_out

router = APIRouter(prefix="/billing", tags=["billing"], dependencies=[Depends(rate_limit(120))])
hooks = APIRouter(prefix="/billing", tags=["billing"])


async def _billing(db: AsyncSession, user: User) -> BillingOut:
    sub = await service.get_subscription(db, user.id)
    return BillingOut(
        enabled=get_provider() is not None, plan=plan_out(service.effective_plan(sub)),
        subscription=SubscriptionOut(
            plan=sub.plan, status=sub.status, current_period_end=service.aware(sub.current_period_end),
            auto_renew=sub.auto_renew, has_card=bool(sub.card_token), card_last4=sub.card_last4,
            card_brand=sub.card_brand, next_retry_at=service.aware(sub.next_retry_at),
        ) if sub else None,
    )


@router.get("/plans", response_model=list[PlanOut])
async def plans():
    return [plan_out(p) for p in PLANS.values()]


@router.get("", response_model=BillingOut)
async def billing(student_id: uuid.UUID | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await _billing(db, await own_student(db, user, student_id))


@router.post("/checkout", response_model=CheckoutOut, dependencies=[Depends(rate_limit(10))])
async def checkout(data: CheckoutIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    plan = PLANS.get(data.plan)
    if not plan or plan.is_free:
        raise HTTPException(400, t("plan_not_found"))
    student = await own_student(db, user, data.student_id)
    p, url = await service.start_checkout(db, user, student, plan, data.auto_renew)
    return CheckoutOut(url=url, payment_id=p.id)


def _mine(user: User):
    return or_(Payment.user_id == user.id, Payment.payer_id == user.id)


@router.get("/payments", response_model=list[PaymentOut])
async def payments(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(select(Payment).where(_mine(user)).order_by(Payment.created_at.desc()).limit(50))
    return rows.all()


@router.get("/payments/{pid}", response_model=PaymentOut)
async def payment(pid: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    p = await db.scalar(select(Payment).where(Payment.id == pid, _mine(user)))
    if not p:
        raise HTTPException(404, t("payment_not_found"))
    return await service.refresh_payment(db, p)


@router.post("/cancel", response_model=BillingOut)
async def cancel(student_id: uuid.UUID | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Turn off auto-renewal; the paid period stays available until its end."""
    student = await own_student(db, user, student_id)
    sub = await service.get_subscription(db, student.id)
    if sub:
        sub.auto_renew, sub.next_retry_at = False, None
        await db.commit()
    return await _billing(db, student)


@router.post("/resume", response_model=BillingOut)
async def resume(student_id: uuid.UUID | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    student = await own_student(db, user, student_id)
    sub = await service.get_subscription(db, student.id)
    if not sub or not sub.card_token or service.effective_plan(sub).is_free:
        raise HTTPException(400, t("no_saved_card"))
    sub.auto_renew = True
    await db.commit()
    return await _billing(db, student)


@router.delete("/card", response_model=BillingOut)
async def delete_card(student_id: uuid.UUID | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    student = await own_student(db, user, student_id)
    sub = await service.get_subscription(db, student.id)
    if sub:
        sub.card_token, sub.card_last4, sub.card_brand, sub.auto_renew = None, "", "", False
        await db.commit()
    return await _billing(db, student)


@hooks.post("/webhook/{provider}")
async def webhook(provider: str, request: Request, db: AsyncSession = Depends(get_db)):
    """Payment notifications. Must answer 200 once processed, otherwise the provider retries."""
    impl = get_provider(provider)
    if not impl or impl.name != get_settings().payment_provider:
        raise HTTPException(404)
    tx = await impl.webhook(request)
    if tx:
        await service.apply_tx(db, tx)
    return {"ok": True}


def _fake() -> Fake:
    impl = get_provider()
    if not isinstance(impl, Fake):
        raise HTTPException(404)
    return impl


@hooks.get("/fake/{pid}", response_class=HTMLResponse, include_in_schema=False)
async def fake_page(pid: uuid.UUID, save_card: int = 0, db: AsyncSession = Depends(get_db)):
    _fake()
    p = await db.get(Payment, pid)
    if not p:
        raise HTTPException(404)
    amount = html.escape(service.money(p.amount, p.currency))
    return f"""<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Тестовая оплата</title><body style="font:16px system-ui;max-width:420px;margin:12vh auto;padding:0 20px">
<h2>Тестовая страница оплаты</h2><p>{html.escape(get_plan(p.plan).name)} &middot; <b>{amount}</b>{" &middot; карта сохранится для автопродления" if save_card else ""}</p>
<p style="color:#777">BILLING_PROVIDER=fake (только для разработки). Деньги не списываются.</p>
<form method="post"><input type="hidden" name="save_card" value="{int(bool(save_card))}">
<button name="result" value="ok" style="padding:10px 18px">Оплатить</button>
<button name="result" value="fail" style="padding:10px 18px">Отклонить</button></form></body>"""


@hooks.post("/fake/{pid}", include_in_schema=False)
async def fake_complete(pid: uuid.UUID, request: Request, db: AsyncSession = Depends(get_db)):
    impl = _fake()
    form = parse_qs((await request.body()).decode())
    p = await db.get(Payment, pid)
    if not p or p.status != "pending":
        raise HTTPException(404)
    await service.apply_tx(db, impl.complete(p, ok=form.get("result") == ["ok"], save_card=form.get("save_card") == ["1"]))
    return RedirectResponse(service.return_url(p), 303)
