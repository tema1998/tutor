"""Background worker: `python -m app.worker [--queues emails,default] [--concurrency 4]`."""
import argparse
import asyncio
import importlib
import logging
import os
import pkgutil
import random
import signal
import socket
import time
import traceback
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import and_, or_, select, update

from . import backups
from . import tasks as tasks_pkg
from .config import get_settings
from .db import SessionLocal, engine
from .models import Job, now
from .queue import PERIODIC, REGISTRY, PermanentError, enqueue

log = logging.getLogger("worker")
LEASE_MARGIN = 30


def discover() -> None:
    for m in pkgutil.iter_modules(tasks_pkg.__path__):
        importlib.import_module(f"{tasks_pkg.__name__}.{m.name}")


@dataclass
class Claimed:
    id: Any
    task: str
    payload: dict
    attempts: int
    max_attempts: int
    timeout: int


class Worker:
    def __init__(self, queues: list[str] | None = None, concurrency: int = 4, poll: float = 1.0):
        self.queues, self.concurrency, self.poll = queues or None, concurrency, poll
        self.id = f"{socket.gethostname()}:{os.getpid()}"[:100]
        self.running: set[asyncio.Task] = set()
        self.stopping = asyncio.Event()

    def stop(self) -> None:
        if not self.stopping.is_set():
            log.info("Остановка воркера: дожидаюсь текущих задач")
            self.stopping.set()

    async def _sleep(self, timeout: float | None, tasks: set[asyncio.Task] = frozenset()) -> None:
        stop = asyncio.ensure_future(self.stopping.wait())
        await asyncio.wait({stop, *tasks}, timeout=timeout, return_when=asyncio.FIRST_COMPLETED)
        stop.cancel()

    async def claim(self, limit: int) -> list[Claimed]:
        t = now()
        ready = or_(
            and_(Job.status == "queued", Job.run_at <= t),
            and_(Job.status == "running", Job.locked_until < t),
        )
        sub = select(Job.id).where(ready, Job.task.in_(list(REGISTRY)))
        if self.queues:
            sub = sub.where(Job.queue.in_(self.queues))
        sub = sub.order_by(Job.priority.desc(), Job.run_at).limit(limit).with_for_update(skip_locked=True)
        stmt = (
            update(Job).where(Job.id.in_(sub.scalar_subquery()))
            .values(status="running", attempts=Job.attempts + 1, worker=self.id, locked_until=t)
            .returning(Job.id, Job.task, Job.payload, Job.attempts, Job.max_attempts, Job.timeout)
            .execution_options(synchronize_session=False)
        )
        async with SessionLocal() as db:
            jobs = [Claimed(*r) for r in (await db.execute(stmt)).all()]
            for j in jobs:
                await db.execute(
                    update(Job).where(Job.id == j.id)
                    .values(locked_until=t + timedelta(seconds=j.timeout + LEASE_MARGIN))
                    .execution_options(synchronize_session=False)
                )
            await db.commit()
        return jobs

    async def _save(self, job: Claimed, **values: Any) -> None:
        stmt = (
            update(Job).where(Job.id == job.id, Job.status == "running", Job.attempts == job.attempts)
            .values(locked_until=None, **values).execution_options(synchronize_session=False)
        )
        for i in range(5):
            try:
                async with SessionLocal() as db:
                    await db.execute(stmt)
                    await db.commit()
                return
            except Exception:
                log.exception("Не удалось сохранить статус задачи %s (попытка %d)", job.id, i + 1)
                await asyncio.sleep(2 ** i)

    async def execute(self, job: Claimed) -> None:
        task = REGISTRY[job.task]
        if job.attempts > job.max_attempts:
            log.error("job=%s task=%s: превышен таймаут или воркер упал, попытки исчерпаны", job.id, job.task)
            await self._save(job, status="failed", finished_at=now(), last_error="Lease expired: воркер упал или задача зависла")
            return
        started = time.monotonic()
        try:
            await asyncio.wait_for(task(**job.payload), timeout=job.timeout)
        except asyncio.CancelledError:
            await self._save(job, status="queued", attempts=job.attempts - 1, run_at=now(), worker="")
            raise
        except Exception as e:
            err = ("Timeout\n" if isinstance(e, asyncio.TimeoutError) else "") + traceback.format_exc()[-4000:]
            if isinstance(e, PermanentError) or job.attempts >= job.max_attempts:
                log.error("job=%s task=%s провалена окончательно (попытка %d): %s", job.id, job.task, job.attempts, e)
                await self._save(job, status="failed", finished_at=now(), last_error=err)
            else:
                delay = task.backoff(job.attempts)
                delay += random.uniform(0, delay * 0.1)
                log.warning("job=%s task=%s ошибка (попытка %d), повтор через %.0f c: %s", job.id, job.task, job.attempts, delay, e)
                await self._save(job, status="queued", run_at=now() + timedelta(seconds=delay), last_error=err)
        else:
            log.info("job=%s task=%s выполнена за %.2f c", job.id, job.task, time.monotonic() - started)
            await self._save(job, status="done", finished_at=now(), last_error="")

    async def schedule(self) -> None:
        for task, every in PERIODIC:
            secs = every.total_seconds()
            slot = int(time.time() // secs)
            async with SessionLocal() as db:
                await enqueue(
                    db, task.name, queue=task.queue, priority=task.priority, max_attempts=task.max_attempts,
                    timeout=task.timeout, run_at=datetime.fromtimestamp(slot * secs, timezone.utc),
                    dedup_key=f"periodic:{task.name}:{slot}",
                )
                await db.commit()

    async def _scheduler(self) -> None:
        while not self.stopping.is_set():
            try:
                await self.schedule()
            except Exception:
                log.exception("Ошибка планировщика периодических задач")
            await self._sleep(15)

    async def run(self, shutdown_timeout: float = 25) -> None:
        log.info("Воркер %s запущен: очереди=%s, задач=%d, параллельно=%d",
                 self.id, ",".join(self.queues or ["*"]), len(REGISTRY), self.concurrency)
        scheduler = asyncio.create_task(self._scheduler()) if PERIODIC else None
        backup_worker = None
        if engine.dialect.name == "postgresql" and (self.queues is None or "backups" in self.queues):
            backup_worker = asyncio.create_task(backups.run_worker(self.stopping))
        while not self.stopping.is_set():
            free = self.concurrency - len(self.running)
            if free <= 0:
                await self._sleep(None, set(self.running))
                continue
            try:
                jobs = await self.claim(free)
            except Exception:
                log.exception("Не удалось получить задачи из БД, повтор через 5 c")
                await self._sleep(5)
                continue
            for j in jobs:
                t = asyncio.create_task(self.execute(j))
                self.running.add(t)
                t.add_done_callback(self.running.discard)
            if len(jobs) < free:
                await self._sleep(self.poll)
        if scheduler:
            scheduler.cancel()
        if self.running:
            _, pending = await asyncio.wait(set(self.running), timeout=shutdown_timeout)
            for t in pending:
                t.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
        if backup_worker:
            await backup_worker
        log.info("Воркер остановлен")


async def drain(queues: list[str] | None = None, max_jobs: int = 1000) -> int:
    """Execute ready jobs in the current process until none are left. For tests and scripts."""
    w, done = Worker(queues), 0
    while done < max_jobs and (jobs := await w.claim(1)):
        await w.execute(jobs[0])
        done += 1
    return done


async def main() -> None:
    s = get_settings()
    p = argparse.ArgumentParser(description="Фоновый обработчик задач")
    p.add_argument("--queues", default=s.worker_queues, help="Список очередей через запятую (по умолчанию все)")
    p.add_argument("--concurrency", type=int, default=s.worker_concurrency)
    args = p.parse_args()
    discover()
    w = Worker([q.strip() for q in args.queues.split(",") if q.strip()], args.concurrency, s.worker_poll_seconds)
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, w.stop)
        except NotImplementedError:
            signal.signal(sig, lambda *_: loop.call_soon_threadsafe(w.stop))
    try:
        await w.run(s.worker_shutdown_seconds)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    asyncio.run(main())
