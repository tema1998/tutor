import os

os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///./test.db")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

from datetime import timedelta  # noqa: E402

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

from app import activity  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Payment, Subscription, User, UserActivity, now  # noqa: E402
from app.security import create_access_token  # noqa: E402


@pytest.fixture
async def client():
    activity._seen.clear()
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.drop_all)
        await c.run_sync(Base.metadata.create_all)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as ac:
        yield ac


def _pay(user: User, paid: int, end: int) -> Payment:
    t = now()
    return Payment(user_id=user.id, provider="fake", plan="standard", kind="subscription", amount=1990, currency="BYN",
                   status="succeeded", paid_at=t + timedelta(days=paid), period_end=t + timedelta(days=end))


async def test_metrics(client):
    t, d = now(), activity.today()
    async with SessionLocal() as s:
        admin, a, b, c, dd = (User(email=f"{n}@x.com", consent_version="1", is_admin=n == "admin")
                              for n in ("admin", "a", "b", "c", "d"))
        s.add_all([admin, a, b, c, dd])
        await s.flush()
        s.add_all([
            Subscription(user_id=a.id, plan="standard", current_period_end=t + timedelta(days=25)),
            Subscription(user_id=c.id, plan="standard", status="canceled", current_period_end=t - timedelta(days=10)),
            Subscription(user_id=dd.id, plan="standard", current_period_end=t + timedelta(days=25)),
            _pay(a, -5, 25),             # new customer
            _pay(c, -40, -10),           # was paying 30 days ago, gone now -> churned
            _pay(dd, -35, -5), _pay(dd, -5, 25),  # retained
            UserActivity(user_id=a.id, day=d - timedelta(days=3)),
            UserActivity(user_id=b.id, day=d - timedelta(days=20)),
            UserActivity(user_id=c.id, day=d - timedelta(days=40)),
        ])
        await s.commit()
        from app.security import create_admin_token
        h = {"Authorization": "Bearer " + create_admin_token()}

    await client.get("/api/me", headers={"Authorization": "Bearer " + create_access_token(str(admin.id))})
    await client.get("/api/me", headers={"Authorization": "Bearer " + create_access_token(str(a.id))})
    assert (await client.get("/api/admin/metrics", headers={"Authorization": "Bearer " + create_access_token(str(a.id))})).status_code == 403
    r = await client.get("/api/admin/metrics", headers=h)
    assert r.status_code == 200
    m = r.json()
    assert (m["dau"], m["wau"], m["mau"]) == (2, 2, 3)  # admin + a today (requests above), b within 30 days
    assert (m["users"], m["paying"], m["mrr"], m["arr"], m["arpu"]) == (5, 2, 3980, 47760, 1990)
    assert m["revenue"] == 3980
    assert (m["churned"], m["new_paying"], m["churn_rate"], m["mrr_churn_rate"]) == (1, 1, 0.5, 0.5)
    assert m["plans"] == [{"plan": "standard", "count": 2, "mrr": 3980}]
    assert len(m["series"]) == 30
    assert m["series"][-1] == {"date": d.isoformat(), "dau": 2, "paying": 2, "mrr": 3980}
    assert m["series"][0]["paying"] == 2  # c and d were paying 29 days ago

    assert (await client.get("/api/admin/metrics", headers=h)).json()["dau"] == 2  # no duplicate activity rows
