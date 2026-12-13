"""Learning core: answer checking, plan quotas, adaptive task picking, exam grading and progress statistics."""
import random
import uuid
from collections import defaultdict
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
from .models import AiRequest, Attempt, ExamSession, Subject, Task, Topic, User, now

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
            Attempt.user_id == user_id, Attempt.source == "trainer", Attempt.created_at >= today)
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


# ---- trainer ----

async def pick_task(
    db: AsyncSession, user: User, subject_id: str, topic_id: uuid.UUID | None, exclude: uuid.UUID | None,
) -> Task | None:
    """New tasks first, then ones answered wrong last time, then the longest-unseen third."""
    q = select(Task.id).where(Task.subject_id == subject_id, Task.is_published.is_(True))
    if topic_id:
        q = q.where(Task.topic_id == topic_id)
    ids = set(await db.scalars(q))
    if exclude and len(ids) > 1:
        ids.discard(exclude)
    if not ids:
        return None
    last: dict[uuid.UUID, tuple[bool, datetime]] = {}
    rows = await db.execute(
        select(Attempt.task_id, Attempt.correct, Attempt.created_at)
        .where(Attempt.user_id == user.id, Attempt.subject_id == subject_id).order_by(Attempt.created_at)
    )
    for tid, ok, at in rows:
        if tid in ids:
            last[tid] = (ok, aware(at))
    unseen = [i for i in ids if i not in last]
    wrong = [i for i in ids if i in last and not last[i][0]]
    stale = sorted(last, key=lambda i: last[i][1])[: max(1, len(last) // 3)]
    return await db.get(Task, random.choice(unseen or wrong or stale))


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
