import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .. import edu
from ..db import get_db
from ..deps import current_user, own_student
from ..edu_schemas import ExamAnswerIn, ExamHistoryItem, ExamSessionOut, VariantOut
from ..i18n import t
from ..models import ExamSession, ExamVariant, Subject, Task, User, now
from ..ratelimit import rate_limit

router = APIRouter(prefix="/exams", tags=["exams"], dependencies=[Depends(rate_limit(240))])


async def _session(db: AsyncSession, sid: uuid.UUID, user: User, write: bool = False) -> ExamSession:
    """The student's own session; a parent may read (not change) their child's sessions. Expired ones get graded."""
    s = await db.get(ExamSession, sid)
    if s and s.user_id != user.id:
        child = await db.get(User, s.user_id)
        if write or not child or child.parent_id != user.id:
            s = None
    if not s:
        raise HTTPException(404, t("exam_not_found"))
    if edu.expired(s):
        await edu.finish_exam(db, s)
        await db.commit()
    return s


async def _out(db: AsyncSession, s: ExamSession) -> ExamSessionOut:
    by_id = {str(x.id): x for x in await db.scalars(select(Task).where(Task.id.in_([uuid.UUID(i) for i in s.task_ids])))}
    tasks = await edu.task_out(db, [by_id[i] for i in s.task_ids if i in by_id])
    return ExamSessionOut(
        id=s.id, variant_id=s.variant_id, subject_id=s.subject_id, title=s.title, started_at=edu.aware(s.started_at),
        deadline=edu.aware(s.deadline), finished_at=s.finished_at and edu.aware(s.finished_at), server_time=now(),
        tasks=tasks, answers=s.answers, result=await edu.exam_result(db, s),
    )


@router.get("", response_model=list[VariantOut])
async def variants(subject: str | None = None, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    q = select(ExamVariant).join(Subject, Subject.id == ExamVariant.subject_id).where(
        ExamVariant.is_published.is_(True), Subject.is_active.is_(True))
    if subject:
        q = q.where(ExamVariant.subject_id == subject)
    rows = (await db.scalars(q.order_by(ExamVariant.created_at.desc()))).all()
    mine = (await db.scalars(select(ExamSession).where(
        ExamSession.user_id == user.id, ExamSession.variant_id.in_([v.id for v in rows])))).all() if rows else []
    out = []
    for v in rows:
        runs = [s for s in mine if s.variant_id == v.id]
        active = next((s for s in runs if not s.finished_at and not edu.expired(s)), None)
        scores = [s.score for s in runs if s.score is not None]
        out.append(VariantOut(
            id=v.id, subject_id=v.subject_id, title=v.title, description=v.description, minutes=v.minutes,
            tasks=len(v.task_ids), attempts=len([s for s in runs if s.finished_at or edu.expired(s)]),
            best_score=max(scores) if scores else None, active_session_id=active.id if active else None,
        ))
    return out


@router.post("/{vid}/start", response_model=ExamSessionOut, dependencies=[Depends(rate_limit(20))])
async def start(vid: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    v = await db.get(ExamVariant, vid)
    if not v or not v.is_published or not (s := await db.get(Subject, v.subject_id)) or not s.is_active:
        raise HTTPException(404, t("variant_not_found"))
    running = (await db.scalars(select(ExamSession).where(
        ExamSession.user_id == user.id, ExamSession.variant_id == vid, ExamSession.finished_at.is_(None)))).all()
    for s in running:
        if not edu.expired(s):
            return await _out(db, s)
        await edu.finish_exam(db, s)
    published = set(map(str, await db.scalars(select(Task.id).where(
        Task.id.in_([uuid.UUID(i) for i in v.task_ids]), Task.is_published.is_(True)))))
    task_ids = [i for i in v.task_ids if i in published]
    if not task_ids:
        raise HTTPException(400, t("exam_empty"))
    await edu.spend(db, user, "weekly_exams")
    s = ExamSession(user_id=user.id, variant_id=v.id, subject_id=v.subject_id, title=v.title, task_ids=task_ids,
                    answers={}, started_at=now(), deadline=now() + timedelta(minutes=v.minutes))
    db.add(s)
    await db.commit()
    return await _out(db, s)


@router.get("/sessions", response_model=list[ExamHistoryItem])
async def history(
    student_id: uuid.UUID | None = None, subject: str | None = None, limit: int = Query(30, ge=1, le=100),
    user: User = Depends(current_user), db: AsyncSession = Depends(get_db),
):
    student = await own_student(db, user, student_id)
    q = select(ExamSession).where(ExamSession.user_id == student.id)
    if subject:
        q = q.where(ExamSession.subject_id == subject)
    rows = (await db.scalars(q.order_by(ExamSession.started_at.desc()).limit(limit))).all()
    return [ExamHistoryItem(id=s.id, subject_id=s.subject_id, title=s.title, started_at=edu.aware(s.started_at),
                            finished_at=s.finished_at and edu.aware(s.finished_at), score=s.score, correct=s.correct,
                            total=s.total or len(s.task_ids)) for s in rows]


@router.get("/sessions/{sid}", response_model=ExamSessionOut)
async def session(sid: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await _out(db, await _session(db, sid, user))


@router.put("/sessions/{sid}/answers", status_code=204)
async def save_answer(sid: uuid.UUID, data: ExamAnswerIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    s = await _session(db, sid, user, write=True)
    if s.finished_at:
        raise HTTPException(409, t("exam_finished"))
    tid = str(data.task_id)
    task = await db.get(Task, data.task_id) if tid in s.task_ids else None
    if not task:
        raise HTTPException(404, t("task_not_found"))
    answers = {**s.answers}
    if ans := edu.clean_answer(task, data.answer):
        answers[tid] = ans
    else:
        answers.pop(tid, None)
    s.answers = answers
    await db.commit()


@router.post("/sessions/{sid}/finish", response_model=ExamSessionOut)
async def finish(sid: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    s = await _session(db, sid, user, write=True)
    await edu.finish_exam(db, s)
    await db.commit()
    return await _out(db, s)
