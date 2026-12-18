"""Learning core: answer checking, plan quotas, adaptive task picking, exam grading and progress statistics."""
import random
import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .billing import current_plan
from .billing.plans import UNLIMITED, Plan
from .edu_schemas import (
    DayStats, ExamPoint, ExamResult, Quota, ReviewItem, StatsOut, SubjectStats, TaskOut, TopicStats,
)
from .i18n import t
from .models import AiRequest, Attempt, ExamSession, Mistake, Subject, Task, Topic, User, now

TZ = timezone(timedelta(hours=3))  # Belarus: UTC+3 all year
FORECAST_WINDOW = 50  # recent trainer answers used for the forecast


def aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def local_day(d: datetime) -> date:
    return aware(d).astimezone(TZ).date()


def day_start(d: datetime | None = None) -> datetime:
    return (d or now()).astimezone(TZ).replace(hour=0, minute=0, second=0, microsecond=0)


# ---- answers ----

def _norm(s: str) -> str:
    return "".join(s.strip().lower().replace("ё", "е").replace(",", ".").split())


def _num(s: str) -> float | None:
    try:
        return float(s)
    except ValueError:
        return None


def clean_answer(task: Task, answer: list[str]) -> list[str]:
    """Drop junk from a student's answer: unknown option indices, extra picks for single choice, blank short answers."""
    if task.kind == "short":
        return [answer[0].strip()[:100]] if answer and answer[0].strip() else []
    valid = {str(i) for i in range(len(task.options))}
    picked = sorted({a for a in answer if a in valid}, key=int)
    return picked[:1] if task.kind == "single" else picked


def check(task: Task, answer: list[str]) -> bool:
    if task.kind != "short":
        return bool(answer) and set(answer) == set(task.answer)
    given = _norm(answer[0]) if answer else ""
    if not given:
        return False
    for ref in map(_norm, task.answer):
        x, y = _num(given), _num(ref)
        if given == ref or (x is not None and y is not None and abs(x - y) < 1e-9):
            return True
    return False


async def task_out(db: AsyncSession, tasks: list[Task]) -> list[TaskOut]:
    topic_ids = {x.topic_id for x in tasks if x.topic_id}
    titles = dict((await db.execute(select(Topic.id, Topic.title).where(Topic.id.in_(topic_ids)))).all()) if topic_ids else {}
    return [TaskOut(
        id=x.id, subject_id=x.subject_id, topic_id=x.topic_id, topic=titles.get(x.topic_id, ""), part=x.part, kind=x.kind,
        text=x.text, image_url=x.image_url, options=x.options, points=x.points, difficulty=x.difficulty,
    ) for x in tasks]


# ---- quotas ----

async def _used(db: AsyncSession, user_id: uuid.UUID, key: str) -> int:
    today = day_start().astimezone(timezone.utc)
    if key == "daily_tasks":
        q = select(func.count()).select_from(Attempt).where(
            Attempt.user_id == user_id, Attempt.source.in_(("trainer", "review")), Attempt.created_at >= today)
    elif key == "weekly_exams":
        q = select(func.count()).select_from(ExamSession).where(
            ExamSession.user_id == user_id, ExamSession.started_at >= now() - timedelta(days=7))
    else:
        q = select(func.count()).select_from(AiRequest).where(AiRequest.user_id == user_id, AiRequest.created_at >= today)
    return await db.scalar(q) or 0


def _quota(plan: Plan, key: str, used: int) -> Quota:
    limit = plan.limit(key)
    if limit >= UNLIMITED:
        return Quota(limit=None, used=used, left=None)
    return Quota(limit=limit, used=used, left=max(limit - used, 0))


async def quota(db: AsyncSession, user: User, key: str, plan: Plan | None = None) -> Quota:
    return _quota(plan or await current_plan(db, user), key, await _used(db, user.id, key))


async def spend(db: AsyncSession, user: User, key: str) -> Quota:
    """Check there is room for one more use (402 otherwise); returns the quota *before* spending."""
    q = await quota(db, user, key)
    if q.left == 0:
        raise HTTPException(402, t(f"{key}_limit", limit=q.limit))
    return q


def after_one(q: Quota) -> int | None:
    return None if q.left is None else q.left - 1


# ---- mistakes and analogs ----

REVIEW_DAYS = (1, 3, 7)  # spacing after the 1st and 2nd correct answer
RESOLVE_AT = 3  # spaced correct answers (on the task or its analogs) that close a mistake
RECENT_SECONDS = 600  # don't show the same task again within 10 minutes


@dataclass
class PoolTask:
    id: uuid.UUID
    topic_id: uuid.UUID | None
    cluster_id: uuid.UUID | None
    skills: set[str]
    difficulty: int


async def task_pool(db: AsyncSession, subject_id: str) -> dict[uuid.UUID, PoolTask]:
    rows = await db.execute(select(Task.id, Task.topic_id, Task.cluster_id, Task.skills, Task.difficulty)
                            .where(Task.subject_id == subject_id, Task.is_published.is_(True)))
    return {i: PoolTask(i, tp, cl, {x.lower() for x in sk or []}, d) for i, tp, cl, sk, d in rows}


def analog_score(a: PoolTask, b: PoolTask) -> float | None:
    """How good `b` is as an analog of `a`: same prototype group first, then shared skills within the topic."""
    if a.id == b.id:
        return None
    cluster = bool(a.cluster_id and a.cluster_id == b.cluster_id)
    topic = bool(a.topic_id and a.topic_id == b.topic_id)
    overlap = len(a.skills & b.skills)
    if not cluster and not (overlap >= 2 or (overlap >= 1 and topic)):
        return None
    return 10 * cluster + 3 * topic + 2 * overlap - abs(a.difficulty - b.difficulty)


@dataclass
class History:
    last: dict[uuid.UUID, tuple[bool, datetime]]  # last attempt per task
    rows: list[tuple[uuid.UUID, bool]]  # every attempt, oldest first


async def history(db: AsyncSession, user_id: uuid.UUID, subject_id: str) -> History:
    rows = (await db.execute(select(Attempt.task_id, Attempt.correct, Attempt.created_at)
                             .where(Attempt.user_id == user_id, Attempt.subject_id == subject_id)
                             .order_by(Attempt.created_at))).all()
    return History(last={tid: (ok, aware(at)) for tid, ok, at in rows}, rows=[(tid, ok) for tid, ok, _ in rows])


def best_analog(pool: dict[uuid.UUID, PoolTask], orig: PoolTask, h: History, exclude: set) -> uuid.UUID | None:
    """Best analog the student hasn't solved correctly in the last 3 days; unseen ones get a bonus."""
    fresh = now() - timedelta(days=3)
    cands = []
    for b in pool.values():
        seen = h.last.get(b.id)
        if b.id in exclude or (seen and seen[0] and seen[1] > fresh) or (seen and seen[1] > now() - timedelta(seconds=RECENT_SECONDS)):
            continue
        sc = analog_score(orig, b)
        if sc is not None:
            cands.append((sc + (2 if not seen else 0), random.random(), b.id))
    return max(cands)[2] if cands else None


def recently_seen(h: History, task_id: uuid.UUID) -> bool:
    seen = h.last.get(task_id)
    return bool(seen and seen[1] > now() - timedelta(seconds=RECENT_SECONDS))


def mistake_origin(m: Mistake, pool: dict[uuid.UUID, PoolTask], difficulty: int = 2) -> PoolTask:
    return pool.get(m.task_id) or PoolTask(m.task_id, m.topic_id, m.cluster_id, {x.lower() for x in m.skills}, difficulty)


def error_note(task: Task, answer: list[str]) -> str:
    """Which typical mistake the chosen wrong option stands for (from option_notes), '' if unknown."""
    if task.kind == "short" or len(task.option_notes or []) != len(task.options):
        return ""
    notes = [task.option_notes[int(a)] for a in answer if a.isdigit() and int(a) < len(task.options) and a not in task.answer]
    return "; ".join(n for n in notes if n and not n.lower().startswith("верно"))[:500]


async def update_mistakes(db: AsyncSession, user_id: uuid.UUID, task: Task, answer: list[str], ok: bool) -> str | None:
    """Wrong → open (or reopen) the mistake, due right away. Correct → a due mistake on this task or an analog
    moves one step (1, 3, 7 days) and closes after RESOLVE_AT. Returns added | progress | resolved | None."""
    if not ok:
        m = await db.scalar(select(Mistake).where(Mistake.user_id == user_id, Mistake.task_id == task.id))
        if not m:
            m = Mistake(user_id=user_id, task_id=task.id, subject_id=task.subject_id, wrong_count=0)
            db.add(m)
        m.status, m.correct_streak, m.resolved_at = "open", 0, None
        m.wrong_count = (m.wrong_count or 0) + 1
        m.last_wrong_at = m.next_review_at = now()
        m.topic_id, m.cluster_id, m.skills = task.topic_id, task.cluster_id, list(task.skills or [])
        m.error_note = error_note(task, answer) or m.error_note or ""
        return "added"
    skills = {x.lower() for x in task.skills or []}
    result = None
    for m in await db.scalars(select(Mistake).where(Mistake.user_id == user_id, Mistake.subject_id == task.subject_id,
                                                    Mistake.status == "open")):
        related = (m.task_id == task.id or (task.cluster_id and m.cluster_id == task.cluster_id)
                   or (m.topic_id and m.topic_id == task.topic_id and skills & {x.lower() for x in m.skills}))
        if not related or aware(m.next_review_at) > now():
            continue
        m.correct_streak += 1
        if m.correct_streak >= RESOLVE_AT:
            m.status, m.resolved_at, result = "resolved", now(), "resolved"
        else:
            m.next_review_at = now() + timedelta(days=REVIEW_DAYS[m.correct_streak - 1])
            result = result or "progress"
    return result


async def record_answer(db: AsyncSession, user: User, task: Task, answer: list[str], ok: bool, source: str) -> str | None:
    db.add(Attempt(user_id=user.id, task_id=task.id, subject_id=task.subject_id, topic_id=task.topic_id,
                   source=source, answer=answer, correct=ok))
    return await update_mistakes(db, user.id, task, answer, ok)


async def due_mistakes(db: AsyncSession, user_id: uuid.UUID, subject_id: str | None = None, due_only: bool = True,
                       topic_id: uuid.UUID | None = None, limit: int = 30) -> list[Mistake]:
    q = select(Mistake).where(Mistake.user_id == user_id, Mistake.status == "open")
    if subject_id:
        q = q.where(Mistake.subject_id == subject_id)
    if topic_id:
        q = q.where(Mistake.topic_id == topic_id)
    if due_only:
        q = q.where(Mistake.next_review_at <= now())
    return list(await db.scalars(q.order_by(Mistake.next_review_at).limit(limit)))


# ---- trainer ----

@dataclass
class Pick:
    task: Task | None
    reason: str = ""  # review | weak | new | repeat
    note: str = ""


async def pick_task(
    db: AsyncSession, user: User, subject_id: str, topic_id: uuid.UUID | None, exclude: uuid.UUID | None,
) -> Pick:
    """Due mistake reviews first (an analog, else the task itself), then unseen tasks on weak skills, then unseen
    tasks, then ones answered wrong last time, then the longest-unseen third."""
    pool = await task_pool(db, subject_id)
    scope = {i: p for i, p in pool.items() if not topic_id or p.topic_id == topic_id}
    if exclude and len(scope) > 1:
        scope.pop(exclude, None)
    if not scope:
        return Pick(None)
    h = await history(db, user.id, subject_id)

    for m in await due_mistakes(db, user.id, subject_id, topic_id=topic_id):
        aid = best_analog(scope, mistake_origin(m, pool), h, {exclude, m.task_id})
        if not aid and m.task_id in scope and not recently_seen(h, m.task_id):
            aid = m.task_id
        if aid:
            return Pick(await db.get(Task, aid), "review", m.error_note)

    by_skill: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for tid, ok in h.rows[-300:]:
        for sk in pool[tid].skills if tid in pool else ():
            by_skill[sk][0] += 1
            by_skill[sk][1] += ok
    weak = {sk for sk, (n, c) in by_skill.items() if n >= 2 and c / n < 0.6}
    unseen = [i for i in scope if i not in h.last]
    weak_unseen = [i for i in unseen if scope[i].skills & weak]
    wrong = [i for i in scope if i in h.last and not h.last[i][0]]
    seen = [i for i in scope if i in h.last]
    stale = sorted(seen, key=lambda i: h.last[i][1])[: max(1, len(seen) // 3)]
    for ids, reason in ((weak_unseen, "weak"), (unseen, "new"), (wrong, "repeat"), (stale, "repeat")):
        if ids:
            return Pick(await db.get(Task, random.choice(ids)), reason)
    return Pick(None)


# ---- exams ----

async def finish_exam(db: AsyncSession, s: ExamSession) -> None:
    """Grade a session once and record its answers as attempts. Unanswered tasks score zero but aren't attempts."""
    if s.finished_at:
        return
    tasks = {str(x.id): x for x in await db.scalars(select(Task).where(Task.id.in_([uuid.UUID(i) for i in s.task_ids])))}
    points = max_points = correct = total = 0
    for tid in s.task_ids:
        task = tasks.get(tid)
        if not task:
            continue
        ans = s.answers.get(tid, [])
        ok = check(task, ans)
        total += 1
        max_points += task.points
        if ok:
            correct += 1
            points += task.points
        if ans:
            db.add(Attempt(user_id=s.user_id, task_id=task.id, subject_id=task.subject_id, topic_id=task.topic_id,
                           session_id=s.id, source="exam", answer=ans, correct=ok))
            await update_mistakes(db, s.user_id, task, ans, ok)
    s.points, s.max_points, s.correct, s.total = points, max_points, correct, total
    s.score = round(100 * points / max_points) if max_points else 0
    s.finished_at = min(now(), aware(s.deadline))


def expired(s: ExamSession) -> bool:
    return not s.finished_at and now() > aware(s.deadline) + timedelta(seconds=30)


async def exam_result(db: AsyncSession, s: ExamSession) -> ExamResult | None:
    if not s.finished_at:
        return None
    tasks = await db.scalars(select(Task).where(Task.id.in_([uuid.UUID(i) for i in s.task_ids])))
    review = {str(x.id): ReviewItem(correct=check(x, s.answers.get(str(x.id), [])), correct_answer=x.answer,
                                    solution=x.solution) for x in tasks}
    return ExamResult(score=s.score or 0, points=s.points, max_points=s.max_points, correct=s.correct, total=s.total,
                      review=review)


# ---- statistics ----

def _status(total: int, correct: int) -> str:
    if not total:
        return "new"
    acc = correct / total
    if total >= 2 and acc < 0.6:
        return "weak"
    return "strong" if total >= 5 and acc >= 0.85 else "medium"


def forecast(exam_scores: list[int], recent: list[bool]) -> int | None:
    """Rough CT score estimate: recent mock exams weigh most, trainer accuracy fills in. None until there is enough data."""
    exam = sum(exam_scores[-3:]) / len(exam_scores[-3:]) if exam_scores else None
    acc = 100 * sum(recent) / len(recent) if len(recent) >= 10 else None
    if exam is not None and acc is not None:
        return round(0.7 * exam + 0.3 * acc)
    return round(exam if exam is not None else acc) if (exam is not None or acc is not None) else None


async def stats(db: AsyncSession, user: User) -> StatsOut:
    subjects = (await db.scalars(select(Subject).where(Subject.is_active.is_(True)).order_by(Subject.position))).all()
    topics = (await db.scalars(select(Topic).order_by(Topic.position))).all()
    rows = (await db.execute(
        select(Attempt.subject_id, Attempt.topic_id, Attempt.correct, Attempt.created_at, Attempt.source)
        .where(Attempt.user_id == user.id).order_by(Attempt.created_at)
    )).all()
    exams = (await db.scalars(
        select(ExamSession).where(ExamSession.user_id == user.id, ExamSession.finished_at.is_not(None))
        .order_by(ExamSession.finished_at)
    )).all()

    today = local_day(now())
    per_day: dict[date, list[int]] = defaultdict(lambda: [0, 0])
    by_topic: dict[uuid.UUID, list[int]] = defaultdict(lambda: [0, 0])
    by_subject: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    recent: dict[str, list[bool]] = defaultdict(list)
    for sid, tid, ok, at, source in rows:
        d = per_day[local_day(at)]
        d[0] += 1
        d[1] += ok
        by_subject[sid][0] += 1
        by_subject[sid][1] += ok
        if tid:
            by_topic[tid][0] += 1
            by_topic[tid][1] += ok
        if source == "trainer":
            recent[sid] = (recent[sid] + [ok])[-FORECAST_WINDOW:]

    streak, day = 0, today if today in per_day else today - timedelta(days=1)
    while day in per_day:
        streak, day = streak + 1, day - timedelta(days=1)

    out = []
    for subj in subjects:
        total, correct = by_subject[subj.id]
        scores = [e for e in exams if e.subject_id == subj.id]
        out.append(SubjectStats(
            id=subj.id, name=subj.name, total=total, correct=correct, accuracy=correct / total if total else None,
            forecast=forecast([e.score or 0 for e in scores], recent[subj.id]),
            exams=[ExamPoint(id=e.id, date=aware(e.finished_at), score=e.score or 0) for e in scores[-20:]],
            topics=[TopicStats(id=tp.id, title=tp.title, total=by_topic[tp.id][0], correct=by_topic[tp.id][1],
                               accuracy=by_topic[tp.id][1] / by_topic[tp.id][0] if by_topic[tp.id][0] else None,
                               status=_status(*by_topic[tp.id])) for tp in topics if tp.subject_id == subj.id],
        ))
    total = sum(v[0] for v in per_day.values())
    correct = sum(v[1] for v in per_day.values())
    return StatsOut(
        student=user.full_name or user.username or user.email or "",
        streak=streak, today=per_day[today][0] if today in per_day else 0,
        week=sum(v[0] for d, v in per_day.items() if d > today - timedelta(days=7)),
        total=total, accuracy=correct / total if total else None,
        activity=[DayStats(date=(d := today - timedelta(days=i)).isoformat(), count=per_day[d][0] if d in per_day else 0,
                           correct=per_day[d][1] if d in per_day else 0) for i in range(27, -1, -1)],
        subjects=out,
    )
