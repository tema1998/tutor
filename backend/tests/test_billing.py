import os

os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///./test.db")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

import base64  # noqa: E402
import json  # noqa: E402
import uuid  # noqa: E402
from datetime import timedelta  # noqa: E402

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi import Depends, FastAPI  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.billing import current_plan, ensure_limit, require_feature  # noqa: E402
from app.billing import service  # noqa: E402
from app.billing.providers import Tx, _instances  # noqa: E402
from app.billing.providers.bepaid import BePaid  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.db import Base, SessionLocal, engine, get_db  # noqa: E402
from app.deps import current_user  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Job, Payment, Subscription, User, now  # noqa: E402
from app.security import create_email_token  # noqa: E402
from app.tasks import billing as billing_tasks  # noqa: E402
from app.worker import drain  # noqa: E402


@pytest.fixture
async def client():
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.drop_all)
        await c.run_sync(Base.metadata.create_all)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as ac:
        yield ac


async def login(client, email="u@b.com", admin=False):
    await client.post("/api/auth/register", json={"email": email, "password": "secret123", "accept_terms": True})
    async with SessionLocal() as s:
        u = await s.scalar(select(User).where(User.email == email))
        u.is_admin = admin
        await s.commit()
        uid = u.id
    r = await client.post("/api/auth/verify-email", json={"token": create_email_token(str(uid))})
    from app.security import create_admin_token
    return uid, {"Authorization": "Bearer " + (create_admin_token() if admin else r.json()["access_token"])}


async def pay(client, h, plan="standard", auto_renew=True, result="ok"):
    r = await client.post("/api/billing/checkout", json={"plan": plan, "auto_renew": auto_renew}, headers=h)
    assert r.status_code == 200, r.text
    url = httpx.URL(r.json()["url"])
    assert (await client.get(url.path, params=url.params)).status_code == 200
    save = "1" if auto_renew else "0"
    r2 = await client.post(url.path, content=f"result={result}&save_card={save}",
                           headers={"content-type": "application/x-www-form-urlencoded"})
    assert r2.status_code == 303 and r2.headers["location"].endswith(f"/app/billing?payment={r.json()['payment_id']}")
    return r.json()["payment_id"]


async def sub_of(uid) -> Subscription:
    async with SessionLocal() as s:
        return await s.scalar(select(Subscription).where(Subscription.user_id == uid))


async def test_free_by_default_and_plans(client):
    plans = (await client.get("/api/billing/plans")).json()
    assert [p["id"] for p in plans] == ["free", "standard", "premium"] and plans[1]["currency"] == "BYN"
    assert (await client.get("/api/billing")).status_code == 401
    _, h = await login(client)
    b = (await client.get("/api/billing", headers=h)).json()
    assert b["enabled"] and b["plan"]["id"] == "free" and b["subscription"] is None
    assert (await client.post("/api/billing/checkout", json={"plan": "free"}, headers=h)).status_code == 400
    assert (await client.post("/api/billing/checkout", json={"plan": "nope"}, headers=h)).status_code == 400


async def test_subscribe_with_auto_renew(client):
    uid, h = await login(client)
    pid = await pay(client, h)
    p = (await client.get(f"/api/billing/payments/{pid}", headers=h)).json()
    assert p["status"] == "succeeded" and p["kind"] == "subscription" and p["amount"] == 1990
    b = (await client.get("/api/billing", headers=h)).json()
    assert b["plan"]["id"] == "standard"
    sub = b["subscription"]
    assert sub["auto_renew"] and sub["has_card"] and sub["card_last4"] == "4242" and sub["status"] == "active"
    async with SessionLocal() as s:
        assert await s.scalar(select(Job).where(Job.task == "email.payment_succeeded"))
    assert (await client.post("/api/billing/checkout", json={"plan": "standard"}, headers=h)).status_code == 409
    # another user cannot see the payment
    _, h2 = await login(client, "x@b.com")
    assert (await client.get(f"/api/billing/payments/{pid}", headers=h2)).status_code == 404


async def test_declined_payment_keeps_free(client):
    _, h = await login(client)
    pid = await pay(client, h, result="fail")
    assert (await client.get(f"/api/billing/payments/{pid}", headers=h)).json()["status"] == "failed"
    assert (await client.get("/api/billing", headers=h)).json()["plan"]["id"] == "free"


async def test_one_time_months_stack_and_apply_is_idempotent(client):
    uid, h = await login(client)
    pid = await pay(client, h, auto_renew=False)
    first = service.aware((await sub_of(uid)).current_period_end)
    async with SessionLocal() as s:  # duplicate webhook / poll
        await service.apply_tx(s, Tx(payment_id=pid, status="succeeded", amount=1990, currency="BYN"))
    assert service.aware((await sub_of(uid)).current_period_end) == first
    await pay(client, h, auto_renew=False)
    sub = await sub_of(uid)
    assert service.aware(sub.current_period_end) == service.add_months(first) and not sub.auto_renew and not sub.card_token
    assert len((await client.get("/api/billing/payments", headers=h)).json()) == 2


async def test_amount_mismatch_is_rejected(client):
    uid, h = await login(client)
    r = await client.post("/api/billing/checkout", json={"plan": "standard"}, headers=h)
    async with SessionLocal() as s:
        p = await service.apply_tx(s, Tx(payment_id=r.json()["payment_id"], status="succeeded", amount=1, currency="BYN"))
        assert p.status == "failed" and p.message == "amount_mismatch"
    assert await sub_of(uid) is None


async def test_switching_plan_with_one_time_disables_auto_renew(client):
    uid, h = await login(client)
    await pay(client, h, plan="standard")
    await pay(client, h, plan="premium", auto_renew=False)
    sub = await sub_of(uid)
    assert sub.plan == "premium" and not sub.auto_renew


async def test_cancel_resume_delete_card(client):
    _, h = await login(client)
    assert (await client.post("/api/billing/resume", headers=h)).status_code == 400
    await pay(client, h)
    r = (await client.post("/api/billing/cancel", headers=h)).json()
    assert not r["subscription"]["auto_renew"] and r["plan"]["id"] == "standard"
    assert (await client.post("/api/billing/resume", headers=h)).json()["subscription"]["auto_renew"]
    r = (await client.delete("/api/billing/card", headers=h)).json()
    assert not r["subscription"]["has_card"] and not r["subscription"]["auto_renew"] and r["plan"]["id"] == "standard"


async def _make_due(uid, token=None):
    async with SessionLocal() as s:
        sub = await s.scalar(select(Subscription).where(Subscription.user_id == uid))
        sub.current_period_end = now() + timedelta(minutes=30)
        sub.next_retry_at = None if sub.renew_attempts == 0 else now() - timedelta(minutes=1)
        if token:
            sub.card_token = token
        await s.commit()
        return service.aware(sub.current_period_end)


async def test_renewal_success(client):
    uid, h = await login(client)
    await pay(client, h)
    end = await _make_due(uid)
    await billing_tasks.scan.defer_now()
    await drain(["billing"])
    await drain(["billing"])  # nothing is charged twice
    sub = await sub_of(uid)
    assert service.aware(sub.current_period_end) == service.add_months(end) and sub.status == "active"
    async with SessionLocal() as s:
        renewals = (await s.scalars(select(Payment).where(Payment.kind == "renewal"))).all()
    assert [(p.status, p.amount) for p in renewals] == [("succeeded", 1990)]


async def test_renewal_failures_then_downgrade(client):
    uid, h = await login(client)
    await pay(client, h)
    for attempt in range(1, len(service.RETRY_DELAYS) + 2):
        await _make_due(uid, token="fail-token")
        async with SessionLocal() as s:
            await s.execute(Job.__table__.delete())
            await s.commit()
        await billing_tasks.scan.defer_now()
        await drain(["billing"])
        sub = await sub_of(uid)
        assert sub.renew_attempts == attempt
        if attempt <= len(service.RETRY_DELAYS):
            assert sub.status == "past_due" and service.aware(sub.next_retry_at) > now()
    assert sub.status == "canceled" and not sub.auto_renew
    async with SessionLocal() as s:
        assert len((await s.scalars(select(Job).where(Job.task == "email.renewal_failed"))).all()) == 1
        sub = await s.scalar(select(Subscription).where(Subscription.user_id == uid))
        sub.current_period_end = now() - timedelta(minutes=1)
        await s.commit()
    assert (await client.get("/api/billing", headers=h)).json()["plan"]["id"] == "free"


async def test_past_due_keeps_access_during_grace():
    sub = Subscription(plan="standard", status="past_due", current_period_end=now() - timedelta(days=2))
    assert service.effective_plan(sub).id == "standard"
    sub.current_period_end = now() - service.GRACE - timedelta(minutes=1)
    assert service.effective_plan(sub).id == "free"
    sub.status, sub.current_period_end = "active", now() - timedelta(seconds=1)
    assert service.effective_plan(sub).id == "free"


async def test_feature_gate_and_limits(client):
    mini = FastAPI()

    @mini.get("/api/needs-api", dependencies=[Depends(require_feature("ai_plus"))])
    async def needs_api():
        return {"ok": True}

    @mini.post("/api/projects")
    async def projects(used: int, user: User = Depends(current_user), db=Depends(get_db)):
        ensure_limit(await current_plan(db, user), "daily_ai", used)
        return {"ok": True}

    uid, h = await login(client)
    async with AsyncClient(transport=ASGITransport(app=mini), base_url="http://t") as m:
        assert (await m.get("/api/needs-api", headers=h)).status_code == 402
        assert (await m.post("/api/projects?used=2", headers=h)).status_code == 200
        assert (await m.post("/api/projects?used=3", headers=h)).status_code == 402
        await pay(client, h, plan="premium")
        assert (await m.get("/api/needs-api", headers=h)).status_code == 200
        assert (await m.post("/api/projects?used=3", headers=h)).status_code == 200


async def test_export_delete_and_admin_stats(client):
    uid, h = await login(client)
    _, admin_h = await login(client, "admin@b.com", admin=True)
    await pay(client, h)
    st = (await client.get("/api/admin/stats", headers=admin_h)).json()
    assert st["paying"] == 1 and st["revenue_30d"] == 1990 and st["currency"] == "BYN"
    data = (await client.get("/api/me/export", headers=h)).json()
    assert data["subscription"]["plan"] == "standard" and len(data["payments"]) == 1
    assert (await client.request("DELETE", "/api/me", json={"password": "secret123"}, headers=h)).status_code == 204
    assert await sub_of(uid) is None
    async with SessionLocal() as s:
        [p] = (await s.scalars(select(Payment))).all()
    assert p.user_id is None and p.status == "succeeded"


@pytest.fixture
def bepaid(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "billing_provider", "bepaid")
    monkeypatch.setattr(s, "bepaid_shop_id", "361")
    monkeypatch.setattr(s, "bepaid_secret_key", "sekret")
    calls: list[httpx.Request] = []
    state = {"tx": {}}

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req)
        if req.url.path == "/ctp/api/checkouts":
            return httpx.Response(200, json={"checkout": {"token": "t", "redirect_url": "https://checkout.bepaid.by/v2/checkout?token=t"}})
        if req.url.path.startswith("/transactions/"):
            return httpx.Response(200, json={"transaction": state["tx"]})
        return httpx.Response(404, json={})

    monkeypatch.setitem(_instances, "bepaid", BePaid(transport=httpx.MockTransport(handler)))
    return calls, state


async def test_bepaid_checkout_and_webhook(client, bepaid):
    calls, state = bepaid
    uid, h = await login(client)
    r = await client.post("/api/billing/checkout", json={"plan": "standard", "auto_renew": True}, headers=h)
    assert r.json()["url"].startswith("https://checkout.bepaid.by/")
    pid = r.json()["payment_id"]
    body = json.loads(calls[0].content)["checkout"]
    assert body["order"] == {
        "amount": 1990, "currency": "BYN", "description": "Skillio: тариф «Стандарт», 1 месяц", "tracking_id": pid,
        "additional_data": {"contract": ["recurring", "card_on_file"]},
    }
    assert body["settings"]["notification_url"].endswith("/api/billing/webhook/bepaid")
    assert calls[0].headers["authorization"] == "Basic " + base64.b64encode(b"361:sekret").decode()

    forged = {"transaction": {"uid": "u1", "status": "successful", "tracking_id": pid, "amount": 1990, "currency": "BYN"}}
    assert (await client.post("/api/billing/webhook/bepaid", json=forged)).status_code == 401
    assert (await client.post("/api/billing/webhook/fake", json=forged)).status_code == 404

    # the body says "successful", but the gateway (source of truth) says failed
    auth = {"authorization": "Basic " + base64.b64encode(b"361:sekret").decode()}
    state["tx"] = {**forged["transaction"], "status": "failed", "message": "Declined"}
    assert (await client.post("/api/billing/webhook/bepaid", json=forged, headers=auth)).status_code == 200
    assert calls[-1].url.path == "/transactions/u1"
    async with SessionLocal() as s:
        assert (await s.get(Payment, uuid.UUID(pid))).status == "failed"

    # retry on the same hosted page succeeds (attempts=3)
    state["tx"] = {**forged["transaction"], "uid": "u2", "credit_card": {"token": "card-tok", "last_4": "1111", "brand": "visa"}}
    forged["transaction"]["uid"] = "u2"
    assert (await client.post("/api/billing/webhook/bepaid", json=forged, headers=auth)).status_code == 200
    sub = await sub_of(uid)
    assert sub.plan == "standard" and sub.auto_renew and sub.card_token == "card-tok" and sub.card_last4 == "1111"
