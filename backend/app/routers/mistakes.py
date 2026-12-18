"""«Работа над ошибками»: the student's mistakes, a review session on analogs and AI analogs on demand."""
import logging
import uuid
from collections import Counter

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import ai_tasks, content_ai, edu
from ..ai import track, usage_row
from ..db import get_db
from ..deps import current_user, own_student
from ..edu_schemas import MistakeOut, MistakesOut, MistakeSummary, ReviewNextOut, SkillCount
from ..i18n import t
from ..models import Mistake, Task, User, now
from ..ratelimit import rate_limit

router = APIRouter(prefix="/mistakes", tags=["learning"], dependencies=[Depends(rate_limit(240))])
log = logging.getLogger("ai")


async def _outs(db: AsyncSession, ms: list[Mistake]) -> list[MistakeOut]:
    tasks = {x.id: x for x in await db.scalars(select(Task).where(Task.id.in_([m.task_id for m in ms])))} if ms else {}
    outs = {x.id: x for x in await edu.task_out(db, list(tasks.values()))}
    return [MistakeOut(id=m.id, task=outs[m.task_id], status=m.status, wrong_count=m.wrong_count,
                       correct_streak=m.correct_streak, need=edu.RESOLVE_AT, error_note=m.error_note, skills=m.skills,
                       last_wrong_at=m.last_wrong_at, next_review_at=m.next_review_at, resolved_at=m.resolved_at)
            for m in ms if m.task_id in outs]


async def _summary(db: AsyncSession, user_id: uuid.UUID, subject: str | None) -> MistakeSummary:
    q = select(Mistake.status, func.count()).where(Mistake.user_id == user_id)
    due = select(func.count()).select_from(Mistake).where(Mistake.user_id == user_id, Mistake.status == "open",
                                                           Mistake.next_review_at <= now())
    if subject:
        q, due = q.where(Mistake.subject_id == subject), due.where(Mistake.subject_id == subject)
    counts = dict((await db.execute(q.group_by(Mistake.status))).all())
    return MistakeSummary(open=counts.get("open", 0), resolved=counts.get("resolved", 0), due=await db.scalar(due) or 0)


@router.get("/summary", response_model=MistakeSummary)
async def summary(subject: str | None = None, student_id: uuid.UUID | None = None,
                  user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await _summary(db, (await own_student(db, user, student_id)).id, subject)


@router.get("", response_model=MistakesOut)
async def mistakes(
    subject: str | None = None, status: str = Query("open", pattern="^(open|resolved)$"), student_id: uuid.UUID | None = None,
    user: User = Depends(current_user), db: AsyncSession = Depends(get_db),
):
    student = await own_student(db, user, student_id)
    q = select(Mistake).where(Mistake.user_id == student.id, Mistake.status == status)
    if subject:
        q = q.where(Mistake.subject_id == subject)
    ms = list(await db.scalars(q.order_by(Mistake.next_review_at if status == "open" else Mistake.resolved_at.desc()).limit(200)))
    open_ms = ms if status == "open" else list(await db.scalars(
        select(Mistake).where(Mistake.user_id == student.id, Mistake.status == "open")))
    skills = Counter(s for m in open_ms for s in m.skills)
    return MistakesOut(summary=await _summary(db, student.id, subject), items=await _outs(db, ms),
                       skills=[SkillCount(skill=s, open=n) for s, n in skills.most_common(12)])


@router.get("/next", response_model=ReviewNextOut)
async def next_review(subject: str, exclude: uuid.UUID | None = None, user: User = Depends(current_user),
                      db: AsyncSession = Depends(get_db)):
    """Next task of the review session: an analog of the most overdue mistake, else the task itself; when neither is
    available, the mistake comes back with `can_generate` so the student can ask AI for a fresh analog."""
    q = await edu.quota(db, user, "daily_tasks")
    if q.left == 0:
        return ReviewNextOut(task=None, mistake=None, left=0)
    ms = await edu.due_mistakes(db, user.id, subject, due_only=False)
    if not ms:
        return ReviewNextOut(task=None, mistake=None, left=q.left)
    pool = await edu.task_pool(db, subject)
    h = await edu.history(db, user.id, subject)
    for m in ms:
        aid = edu.best_analog(pool, edu.mistake_origin(m, pool), h, {exclude, m.task_id})
        kind = "analog"
        if not aid and m.task_id in pool and m.task_id != exclude and not edu.recently_seen(h, m.task_id):
            aid, kind = m.task_id, "original"
        if aid:
            task = await db.get(Task, aid)
            return ReviewNextOut(task=(await edu.task_out(db, [task]))[0], mistake=(await _outs(db, [m]))[0], kind=kind,
                                 left=q.left)
    return ReviewNextOut(task=None, mistake=(await _outs(db, [ms[0]]))[0], can_generate=ai_tasks.enabled(), left=q.left)


@router.post("/{mid}/generate", response_model=ReviewNextOut, dependencies=[Depends(rate_limit(10))])
async def generate(mid: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """A fresh AI analog of the mistaken task (counts as one AI request of the plan). Only verified tasks are kept;
    they join the task's group and serve other students too."""
    m = await db.get(Mistake, mid)
    if not m or m.user_id != user.id:
        raise HTTPException(404, t("mistake_not_found"))
    if not ai_tasks.enabled():
        raise HTTPException(503, t("ai_disabled"))
    await edu.spend(db, user, "daily_ai")
    proto = await db.get(Task, m.task_id)
    hint = "Задание для работы над ошибками: проверяй тот же навык на том же уровне."
    if m.error_note:
        hint += f" Ученик ошибся так: {m.error_note}. Сделай так, чтобы эта ошибка снова была возможна и заметна."
    src = await content_ai.source_for(db, proto, hint=hint, analogs=True)
    res = None
    with track() as usage:
        try:
            res = await ai_tasks.rewrite(src)
        except ai_tasks.RewriteError:
            log.warning("student analog failed mistake=%s", mid)
    if not res or res.status != "ok" or res.image_strategy == "manual":
        db.add(usage_row(usage, "student_analog", user.id, proto.id))
        await db.commit()
        raise HTTPException(502, t("ai_analog_unverified"))
    new = await content_ai.save_analog(db, proto, res, published=True, ai_topic=False)
    m.cluster_id = proto.cluster_id
    db.add(usage_row(usage, "student_analog", user.id, new.id))
    await db.commit()
    return ReviewNextOut(task=(await edu.task_out(db, [new]))[0], mistake=(await _outs(db, [m]))[0], kind="analog")
