import os

os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///./test.db")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

from datetime import timedelta  # noqa: E402

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Job, now  # noqa: E402
from app.queue import PERIODIC, PermanentError, Queue  # noqa: E402
from app.worker import Worker, discover, drain  # noqa: E402

q = Queue("test", max_attempts=3, retry_delay=0)
calls: list = []


@q.task(name="test.ok")
async def ok(x: int):
    calls.append(x)


@q.task(name="test.sync")
def sync_task(x: int):
    calls.append(("sync", x))


@q.task(name="test.boom")
async def boom():
    raise RuntimeError("boom")


@q.task(name="test.permanent")
async def permanent():
    raise PermanentError("nope")


@q.task(name="test.slow", timeout=1)
async def slow():
    import asyncio
    await asyncio.sleep(5)


@pytest.fixture(autouse=True)
async def db():
    calls.clear()
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.drop_all)
        await c.run_sync(Base.metadata.create_all)
    async with SessionLocal() as s:
        yield s


async def jobs() -> list[Job]:
    async with SessionLocal() as s:
        return list((await s.scalars(select(Job).order_by(Job.created_at))).all())


async def test_transactional_enqueue(db):
    await ok.defer(db, x=1)
    await db.rollback()
    assert await jobs() == []
    await ok.defer(db, x=2)
    await sync_task.defer(db, x=3)
    await db.commit()
    assert await drain(["test"]) == 2
    assert calls == [2, ("sync", 3)]
    assert {j.status for j in await jobs()} == {"done"}


async def test_retries_then_fail():
    await boom.defer_now()
    await drain(["test"])
    [j] = await jobs()
    assert (j.status, j.attempts) == ("failed", 3)
    assert "boom" in j.last_error and j.finished_at


async def test_permanent_error_no_retry():
    await permanent.defer_now()
    await drain(["test"])
    [j] = await jobs()
    assert (j.status, j.attempts) == ("failed", 1)


async def test_timeout():
    await slow.defer_now()
    w = Worker(["test"])
    [c] = await w.claim(1)
    await w.execute(c)
    [j] = await jobs()
    assert j.status == "queued" and "Timeout" in j.last_error


async def test_delay_and_dedup(db):
    assert await ok.defer(db, x=1, dedup_key="k")
    assert not await ok.defer(db, x=1, dedup_key="k")
    await ok.defer(db, x=2, delay=timedelta(hours=1))
    await db.commit()
    assert await drain(["test"]) == 1
    assert calls == [1]


async def test_lost_job_recovered(db):
    await ok.defer(db, x=7)
    await db.commit()
    w = Worker(["test"])
    [c] = await w.claim(1)
    assert await w.claim(1) == []
    async with SessionLocal() as s:
        j = await s.get(Job, c.id)
        j.locked_until = now() - timedelta(seconds=1)
        await s.commit()
    assert await drain(["test"]) == 1
    [j] = await jobs()
    assert (j.status, j.attempts, calls) == ("done", 2, [7])


async def test_lost_job_exhausted(db):
    await boom.defer(db)
    await db.commit()
    async with SessionLocal() as s:
        j = (await s.scalars(select(Job))).one()
        j.status, j.attempts, j.locked_until = "running", 3, now() - timedelta(seconds=1)
        await s.commit()
    await drain(["test"])
    [j] = await jobs()
    assert j.status == "failed" and "Lease" in j.last_error


async def test_unknown_task_is_kept(db):
    from app.queue import enqueue
    await enqueue(db, "not.registered", queue="test")
    await db.commit()
    assert await drain(["test"]) == 0
    assert (await jobs())[0].status == "queued"


async def test_periodic_scheduled_once():
    discover()
    w = Worker()
    await w.schedule()
    await w.schedule()
    names = [j.task for j in await jobs()]
    assert "maintenance.cleanup" in names and sorted(names) == sorted({t.name for t, _ in PERIODIC})


async def test_register_sends_email_via_queue(monkeypatch):
    sent = []

    async def fake(to, token, lang):
        sent.append((to, lang))

    monkeypatch.setattr("app.mail.send_verification", fake)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        r = await c.post(
            "/api/auth/register", json={"email": "q@b.com", "password": "secret123", "accept_terms": True},
            headers={"Accept-Language": "en-US,en;q=0.9"},
        )
    assert r.status_code == 201
    assert [j.task for j in await jobs()] == ["email.verification"]
    assert sent == []
    await drain(["emails"])
    assert sent == [("q@b.com", "en")]
