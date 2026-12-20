import logging
import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import edu
from ..ai import ExplainRequest, get_ai, track, usage_row
from ..billing import current_plan
from ..db import get_db
from ..deps import current_user, own_student
from ..edu_schemas import (
    AnswerIn, AnswerOut, ExplainIn, ExplainOut, LimitsOut, NextTaskOut, ReportIn, StatsOut, SubjectOut, TopicOut,
)
from ..i18n import t
from ..models import Attempt, ExamVariant, Subject, Task, TaskReport, Topic, User
from ..ratelimit import rate_limit
from ..schemas import plan_out

router = APIRouter(tags=["learning"], dependencies=[Depends(rate_limit(240))])
log = logging.getLogger("ai")


@router.get("/subjects", response_model=list[SubjectOut])
async def subjects(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    subs = (await db.scalars(select(Subject).where(Subject.is_active.is_(True)).order_by(Subject.position))).all()
    published = Task.is_published.is_(True)
    by_topic = dict((await db.execute(select(Task.topic_id, func.count()).where(published).group_by(Task.topic_id))).all())
    by_subject = dict((await db.execute(select(Task.subject_id, func.count()).where(published).group_by(Task.subject_id))).all())
    exams = dict((await db.execute(
        select(ExamVariant.subject_id, func.count()).where(ExamVariant.is_published.is_(True)).group_by(ExamVariant.subject_id)
    )).all())
    topics = (await db.scalars(select(Topic).order_by(Topic.position))).all()
    return [SubjectOut(
        id=s.id, name=s.name, exam_minutes=s.exam_minutes, tasks=by_subject.get(s.id, 0), exams=exams.get(s.id, 0),
        topics=[TopicOut(id=tp.id, title=tp.title, tasks=by_topic.get(tp.id, 0), chapter=tp.chapter,
                         theory=tp.theory or [], guide=tp.guide or []) for tp in topics if tp.subject_id == s.id],
    ) for s in subs]


@router.get("/me/limits", response_model=LimitsOut)
async def limits(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    plan = await current_plan(db, user)
    return LimitsOut(plan=plan_out(plan), **{k: await edu.quota(db, user, k, plan) for k in ("daily_tasks", "weekly_exams", "daily_ai")})


@router.get("/trainer/next", response_model=NextTaskOut)
async def next_task(
    subject: str, topic: uuid.UUID | None = None, exclude: uuid.UUID | None = None,
    user: User = Depends(current_user), db: AsyncSession = Depends(get_db),
):
    subj = await db.get(Subject, subject)
    if not subj or not subj.is_active:
        raise HTTPException(404, t("subject_not_found"))
    q = await edu.quota(db, user, "daily_tasks")
    if q.left == 0:
        return NextTaskOut(task=None, left=0)
    pick = await edu.pick_task(db, user, subject, topic, exclude)
    return NextTaskOut(task=(await edu.task_out(db, [pick.task]))[0] if pick.task else None, left=q.left,
                       reason=pick.reason, note=pick.note)


@router.post("/trainer/answer", response_model=AnswerOut)
async def answer(data: AnswerIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    task = await db.get(Task, data.task_id)
    if not task or not task.is_published:
        raise HTTPException(404, t("task_not_found"))
    q = await edu.spend(db, user, "daily_tasks")
    ans = edu.clean_answer(task, data.answer)
    ok = edu.check(task, ans)
    mistake = await edu.record_answer(db, user, task, ans, ok, data.mode)
    await db.commit()
    return AnswerOut(correct=ok, correct_answer=task.answer, solution=task.solution, left=edu.after_one(q), mistake=mistake)


@router.post("/tasks/{tid}/report", status_code=204, dependencies=[Depends(rate_limit(10, 600))])
async def report(tid: uuid.UUID, data: ReportIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """«Ошибка в задаче»: one open report per user and task (a repeated one updates it)."""
    task = await db.get(Task, tid)
    if not task:
        raise HTTPException(404, t("task_not_found"))
    r = await db.scalar(select(TaskReport).where(TaskReport.user_id == user.id, TaskReport.task_id == tid,
                                                 TaskReport.status == "new"))
    if not r:
        r = TaskReport(user_id=user.id, task_id=tid)
        db.add(r)
    r.reason, r.message = data.reason, data.message.strip()
    await db.commit()


@router.post("/tasks/{tid}/explain", response_model=ExplainOut, dependencies=[Depends(rate_limit(20))])
async def explain(tid: uuid.UUID, data: ExplainIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Step-by-step AI explanation of a task the student has already answered (so it can't be used to cheat)."""
    ai = get_ai()
    if not ai:
        raise HTTPException(503, t("ai_disabled"))
    task = await db.get(Task, tid)
    if not task:
        raise HTTPException(404, t("task_not_found"))
    last = await db.scalar(select(Attempt).where(Attempt.user_id == user.id, Attempt.task_id == tid)
                           .order_by(Attempt.created_at.desc()).limit(1))
    if not last:
        raise HTTPException(400, t("ai_answer_first"))
    q = await edu.spend(db, user, "daily_ai")
    subject = await db.get(Subject, task.subject_id)
    req = ExplainRequest(subject=subject.name if subject else task.subject_id, text=task.text, options=task.options,
                         correct=task.answer, solution=task.solution, student_answer=last.answer, question=data.question.strip())
    try:
        with track() as usage:
            text = await ai.explain(req)
    except Exception:
        log.exception("ai explain failed task=%s", tid)
        raise HTTPException(502, t("ai_failed"))
    db.add(usage_row(usage, "explain", user.id, task.id))
    await db.commit()
    return ExplainOut(text=text, left=edu.after_one(q), demo=ai.demo)


@router.get("/stats", response_model=StatsOut)
async def stats(student_id: uuid.UUID | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await edu.stats(db, await own_student(db, user, student_id))
