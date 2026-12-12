"""Content management for admins: subjects, topics, the task bank and mock CT variants."""
import random
import uuid
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_db
from ..deps import require_admin
from ..edu_schemas import (
    SubjectAdminOut, SubjectIn, SubjectPatch, TaskAdminOut, TaskIn, TaskListOut, TopicAdminOut, TopicIn, TopicPatch,
    VariantAdminOut, VariantGenerateIn, VariantIn, VariantPatch,
)
from ..i18n import t
from ..models import ExamSession, ExamVariant, Subject, Task, Topic
from ..ratelimit import rate_limit

router = APIRouter(
    prefix="/admin/content", tags=["admin"], dependencies=[Depends(require_admin), Depends(rate_limit(300))]
)


async def _get(db: AsyncSession, model, key, msg: str):
    obj = await db.get(model, key)
    if not obj:
        raise HTTPException(404, t(msg))
    return obj


async def _check_refs(db: AsyncSession, subject_id: str, topic_id: uuid.UUID | None) -> None:
    await _get(db, Subject, subject_id, "subject_not_found")
    if topic_id:
        topic = await _get(db, Topic, topic_id, "topic_not_found")
        if topic.subject_id != subject_id:
            raise HTTPException(400, t("topic_not_found"))


# ---- subjects ----

@router.get("/subjects", response_model=list[SubjectAdminOut])
async def subjects(db: AsyncSession = Depends(get_db)):
    rows = (await db.scalars(select(Subject).order_by(Subject.position))).all()
    tasks = dict((await db.execute(select(Task.subject_id, func.count()).group_by(Task.subject_id))).all())
    published = dict((await db.execute(
        select(Task.subject_id, func.count()).where(Task.is_published.is_(True)).group_by(Task.subject_id))).all())
    variants = dict((await db.execute(select(ExamVariant.subject_id, func.count()).group_by(ExamVariant.subject_id))).all())
    return [SubjectAdminOut(id=s.id, name=s.name, position=s.position, exam_minutes=s.exam_minutes, is_active=s.is_active,
                            tasks=tasks.get(s.id, 0), published=published.get(s.id, 0), variants=variants.get(s.id, 0))
            for s in rows]


@router.post("/subjects", response_model=SubjectAdminOut, status_code=201)
async def create_subject(data: SubjectIn, db: AsyncSession = Depends(get_db)):
    if await db.get(Subject, data.id):
        raise HTTPException(409, t("subject_exists"))
    s = Subject(**data.model_dump())
    db.add(s)
    await db.commit()
    return SubjectAdminOut.model_validate(s)


@router.patch("/subjects/{sid}", response_model=SubjectAdminOut)
async def update_subject(sid: str, data: SubjectPatch, db: AsyncSession = Depends(get_db)):
    s = await _get(db, Subject, sid, "subject_not_found")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(s, k, v)
    await db.commit()
    return SubjectAdminOut.model_validate(s)


# ---- topics ----

@router.get("/topics", response_model=list[TopicAdminOut])
async def topics(subject_id: str | None = None, db: AsyncSession = Depends(get_db)):
    q = select(Topic).order_by(Topic.subject_id, Topic.position)
    rows = (await db.scalars(q.where(Topic.subject_id == subject_id) if subject_id else q)).all()
    counts = dict((await db.execute(select(Task.topic_id, func.count()).group_by(Task.topic_id))).all())
    return [TopicAdminOut(id=x.id, subject_id=x.subject_id, title=x.title, position=x.position, tasks=counts.get(x.id, 0))
            for x in rows]


@router.post("/topics", response_model=TopicAdminOut, status_code=201)
async def create_topic(data: TopicIn, db: AsyncSession = Depends(get_db)):
    await _check_refs(db, data.subject_id, None)
    if not data.position:
        data.position = (await db.scalar(select(func.max(Topic.position)).where(Topic.subject_id == data.subject_id)) or 0) + 1
    x = Topic(**data.model_dump())
    db.add(x)
    await db.commit()
    return TopicAdminOut(id=x.id, subject_id=x.subject_id, title=x.title, position=x.position)


@router.patch("/topics/{tid}", response_model=TopicAdminOut)
async def update_topic(tid: uuid.UUID, data: TopicPatch, db: AsyncSession = Depends(get_db)):
    x = await _get(db, Topic, tid, "topic_not_found")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(x, k, v)
    await db.commit()
    return TopicAdminOut(id=x.id, subject_id=x.subject_id, title=x.title, position=x.position)


@router.delete("/topics/{tid}", status_code=204)
async def delete_topic(tid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    """Tasks of the topic stay in the bank without a topic."""
    x = await _get(db, Topic, tid, "topic_not_found")
    await db.execute(update(Task).where(Task.topic_id == tid).values(topic_id=None))
    await db.delete(x)
    await db.commit()


# ---- tasks ----

@router.get("/tasks", response_model=TaskListOut)
async def tasks(
    subject_id: str | None = None, topic_id: uuid.UUID | None = None, part: str = Query("", pattern="^[AB]?$"),
    published: bool | None = None, no_topic: bool = False, q: str = Query("", max_length=100),
    limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0), db: AsyncSession = Depends(get_db),
):
    stmt = select(Task)
    if subject_id:
        stmt = stmt.where(Task.subject_id == subject_id)
    if topic_id:
        stmt = stmt.where(Task.topic_id == topic_id)
    if no_topic:
        stmt = stmt.where(Task.topic_id.is_(None))
    if part:
        stmt = stmt.where(Task.part == part)
    if published is not None:
        stmt = stmt.where(Task.is_published.is_(published))
    if q.strip():
        like = f"%{q.strip().lower().replace('%', '').replace('_', '')}%"
        stmt = stmt.where(or_(func.lower(Task.text).like(like), func.lower(Task.source).like(like)))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = (await db.scalars(stmt.order_by(Task.created_at.desc()).limit(limit).offset(offset))).all()
    return TaskListOut(items=[TaskAdminOut.model_validate(x) for x in rows], total=total)


@router.get("/tasks/{tid}", response_model=TaskAdminOut)
async def get_task(tid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    return await _get(db, Task, tid, "task_not_found")


@router.post("/tasks", response_model=TaskAdminOut, status_code=201)
async def create_task(data: TaskIn, db: AsyncSession = Depends(get_db)):
    await _check_refs(db, data.subject_id, data.topic_id)
    x = Task(**data.model_dump())
    db.add(x)
    await db.commit()
    return x


@router.put("/tasks/{tid}", response_model=TaskAdminOut)
async def update_task(tid: uuid.UUID, data: TaskIn, db: AsyncSession = Depends(get_db)):
    x = await _get(db, Task, tid, "task_not_found")
    await _check_refs(db, data.subject_id, data.topic_id)
    for k, v in data.model_dump().items():
        setattr(x, k, v)
    await db.commit()
    await db.refresh(x)
    return x


@router.delete("/tasks/{tid}", status_code=204)
async def delete_task(tid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    """Also removes the student answers to it (they cascade); prefer unpublishing a task that was already used."""
    x = await _get(db, Task, tid, "task_not_found")
    for v in await db.scalars(select(ExamVariant)):
        if str(tid) in v.task_ids:
            v.task_ids = [i for i in v.task_ids if i != str(tid)]
    await db.delete(x)
    await db.commit()


# ---- variants ----

async def _variant_out(db: AsyncSession, v: ExamVariant) -> VariantAdminOut:
    sessions = await db.scalar(select(func.count()).select_from(ExamSession).where(ExamSession.variant_id == v.id)) or 0
    return VariantAdminOut(id=v.id, subject_id=v.subject_id, title=v.title, description=v.description, minutes=v.minutes,
                           task_ids=[uuid.UUID(i) for i in v.task_ids], is_published=v.is_published,
                           created_at=v.created_at, sessions=sessions)


async def _valid_tasks(db: AsyncSession, subject_id: str, ids: list[uuid.UUID]) -> list[str]:
    ordered = list(dict.fromkeys(ids))
    found = set(await db.scalars(select(Task.id).where(Task.id.in_(ordered), Task.subject_id == subject_id))) if ordered else set()
    if len(found) != len(ordered):
        raise HTTPException(400, t("variant_tasks_invalid"))
    return [str(i) for i in ordered]


@router.get("/variants", response_model=list[VariantAdminOut])
async def variants(subject_id: str | None = None, db: AsyncSession = Depends(get_db)):
    q = select(ExamVariant).order_by(ExamVariant.created_at.desc())
    rows = (await db.scalars(q.where(ExamVariant.subject_id == subject_id) if subject_id else q)).all()
    return [await _variant_out(db, v) for v in rows]


@router.get("/variants/{vid}", response_model=VariantAdminOut)
async def get_variant(vid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    return await _variant_out(db, await _get(db, ExamVariant, vid, "variant_not_found"))


@router.post("/variants", response_model=VariantAdminOut, status_code=201)
async def create_variant(data: VariantIn, db: AsyncSession = Depends(get_db)):
    await _check_refs(db, data.subject_id, None)
    v = ExamVariant(**data.model_dump(exclude={"task_ids"}), task_ids=await _valid_tasks(db, data.subject_id, data.task_ids))
    db.add(v)
    await db.commit()
    return await _variant_out(db, v)


@router.patch("/variants/{vid}", response_model=VariantAdminOut)
async def update_variant(vid: uuid.UUID, data: VariantPatch, db: AsyncSession = Depends(get_db)):
    v = await _get(db, ExamVariant, vid, "variant_not_found")
    for k, val in data.model_dump(exclude_none=True, exclude={"task_ids"}).items():
        setattr(v, k, val)
    if data.task_ids is not None:
        v.task_ids = await _valid_tasks(db, v.subject_id, data.task_ids)
    await db.commit()
    return await _variant_out(db, v)


@router.delete("/variants/{vid}", status_code=204)
async def delete_variant(vid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    """Finished sessions keep their results (the variant link becomes empty)."""
    await db.delete(await _get(db, ExamVariant, vid, "variant_not_found"))
    await db.commit()


def _spread(tasks: list[Task], n: int) -> list[Task]:
    """Pick n tasks round-robin across topics so a variant covers as much of the syllabus as possible."""
    by_topic: dict[uuid.UUID | None, list[Task]] = defaultdict(list)
    for x in random.sample(tasks, len(tasks)):
        by_topic[x.topic_id].append(x)
    pools, picked = list(by_topic.values()), []
    random.shuffle(pools)
    while len(picked) < n and pools:
        for pool in list(pools):
            if len(picked) == n:
                break
            picked.append(pool.pop())
            if not pool:
                pools.remove(pool)
    return sorted(picked, key=lambda x: (x.difficulty, str(x.topic_id)))


@router.post("/variants/generate", response_model=VariantAdminOut, status_code=201)
async def generate_variant(data: VariantGenerateIn, db: AsyncSession = Depends(get_db)):
    """Assemble a draft variant from published tasks: part A first, then part B, easier to harder."""
    await _check_refs(db, data.subject_id, None)
    bank = (await db.scalars(select(Task).where(Task.subject_id == data.subject_id, Task.is_published.is_(True)))).all()
    a, b = [x for x in bank if x.part == "A"], [x for x in bank if x.part == "B"]
    if len(a) < data.part_a or len(b) < data.part_b or not data.part_a + data.part_b:
        raise HTTPException(400, t("not_enough_tasks", a=len(a), b=len(b)))
    chosen = _spread(a, data.part_a) + _spread(b, data.part_b)
    v = ExamVariant(subject_id=data.subject_id, title=data.title, minutes=data.minutes, task_ids=[str(x.id) for x in chosen])
    db.add(v)
    await db.commit()
    return await _variant_out(db, v)
