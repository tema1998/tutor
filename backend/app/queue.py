"""Durable background job queue on top of PostgreSQL.

Jobs are rows in the `jobs` table, written in the caller's transaction (transactional outbox):
if the business transaction commits, the job exists; if it rolls back, the job never existed.
Workers (`python -m app.worker`) claim jobs with SELECT ... FOR UPDATE SKIP LOCKED, so any number
of workers can run in parallel. Delivery is at-least-once: make tasks idempotent.

    from app.queue import Queue

    billing = Queue("billing", max_attempts=10)

    @billing.task(timeout=60)
    async def charge(invoice_id: str): ...

    await charge.defer(db, invoice_id=str(inv.id))   # in your transaction, then db.commit()
    await charge.defer_now(invoice_id="...")         # own transaction, committed immediately

Tasks live in modules of the `app.tasks` package — the worker imports them all automatically.
"""
import asyncio
import inspect
import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.ext.asyncio import AsyncSession

from .db import SessionLocal
from .models import Job, now


class PermanentError(Exception):
    """Raise from a task to fail the job immediately, without retries."""


@dataclass(frozen=True)
class Task:
    name: str
    fn: Callable[..., Any]
    queue: str
    max_attempts: int
    timeout: int
    retry_delay: float
    priority: int

    async def __call__(self, **payload: Any) -> Any:
        if inspect.iscoroutinefunction(self.fn):
            return await self.fn(**payload)
        return await asyncio.to_thread(self.fn, **payload)

    async def defer(
        self, db: AsyncSession, *, delay: timedelta | None = None, run_at: datetime | None = None,
        dedup_key: str | None = None, priority: int | None = None, **payload: Any,
    ) -> bool:
        return await enqueue(
            db, self.name, payload, queue=self.queue, delay=delay, run_at=run_at, dedup_key=dedup_key,
            priority=self.priority if priority is None else priority,
            max_attempts=self.max_attempts, timeout=self.timeout,
        )

    async def defer_now(self, **kwargs: Any) -> bool:
        async with SessionLocal() as db:
            created = await self.defer(db, **kwargs)
            await db.commit()
            return created

    def backoff(self, attempt: int) -> float:
        return min(self.retry_delay * 2 ** (attempt - 1), 3600)


REGISTRY: dict[str, Task] = {}
PERIODIC: list[tuple[Task, timedelta]] = []


class Queue:
    def __init__(self, name: str, *, max_attempts: int = 5, timeout: int = 300, retry_delay: float = 10):
        self.name, self.max_attempts, self.timeout, self.retry_delay = name, max_attempts, timeout, retry_delay

    def task(
        self, fn: Callable[..., Any] | None = None, *, name: str | None = None, max_attempts: int | None = None,
        timeout: int | None = None, retry_delay: float | None = None, priority: int = 0, every: timedelta | None = None,
    ):
        """Register a task. `every=timedelta(...)` also schedules it periodically (once per interval cluster-wide)."""
        def wrap(f: Callable[..., Any]) -> Task:
            t = Task(
                name=name or f"{f.__module__.removeprefix('app.tasks.')}.{f.__name__}", fn=f, queue=self.name,
                max_attempts=max_attempts or self.max_attempts, timeout=timeout or self.timeout,
                retry_delay=self.retry_delay if retry_delay is None else retry_delay, priority=priority,
            )
            if t.name in REGISTRY:
                raise RuntimeError(f"Задача {t.name} уже зарегистрирована")
            REGISTRY[t.name] = t
            if every:
                PERIODIC.append((t, every))
            return t

        return wrap(fn) if fn else wrap


default = Queue("default")


async def enqueue(
    db: AsyncSession, task: str, payload: dict[str, Any] | None = None, *, queue: str = "default",
    delay: timedelta | None = None, run_at: datetime | None = None, dedup_key: str | None = None,
    priority: int = 0, max_attempts: int = 5, timeout: int = 300,
) -> bool:
    """Add a job to the session's transaction. Returns False if a job with the same dedup_key already exists."""
    values = dict(
        id=uuid.uuid4(), queue=queue, task=task, payload=json.loads(json.dumps(payload or {}, default=str)),
        status="queued", priority=priority, attempts=0, max_attempts=max_attempts, timeout=timeout,
        run_at=run_at or now() + (delay or timedelta()), worker="", last_error="", dedup_key=dedup_key,
        created_at=now(),
    )
    dialect = postgresql if db.bind.dialect.name == "postgresql" else sqlite
    stmt = dialect.insert(Job).values(**values)
    if dedup_key:
        stmt = stmt.on_conflict_do_nothing(index_elements=["dedup_key"])
    return (await db.execute(stmt)).rowcount > 0
