"""Content management for admins: subjects, topics, the task bank and mock CT variants."""
import logging
import random
import re
import uuid
from collections import defaultdict
from datetime import timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import RedirectResponse
from pydantic import ValidationError
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .. import ai_parse, ai_tasks, content_ai, storage
from ..ai import track, usage_row
from ..db import get_db
from ..deps import require_admin
from ..edu_schemas import (
    AiUsageOut, AiUsageRow, AnalogIn, AnalogOut, ImageFetchIn, QuoteIn, QuoteOut, QuotePatch, QuotePublicOut,
    ReportAdminOut, ReportPatch, SubjectAdminOut, SubjectIn,
    SubjectPatch, TaskAdminOut, TaskCompleteIn, TaskCompleteOut, TaskImportIn, TaskImportResult, TaskIn, TaskListOut,
    TaskParseFileOut, TaskParseOut, TaskRewriteIn, TaskRewriteOut,
    TopicAdminOut, TopicIn, TopicPatch, VariantAdminOut, VariantGenerateIn, VariantIn, VariantPatch,
)
from ..i18n import t
from ..models import AiRequest, ExamSession, ExamVariant, Quote, Subject, Task, TaskReport, Topic, User, now
from ..ratelimit import rate_limit
from .users import _image_type

router = APIRouter(
    prefix="/admin/content", tags=["admin"], dependencies=[Depends(require_admin), Depends(rate_limit(300))]
)
log = logging.getLogger("ai")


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
    return [TopicAdminOut(id=x.id, subject_id=x.subject_id, title=x.title, position=x.position,
                          chapter=x.chapter, theory=x.theory or [], guide=x.guide or [], tasks=counts.get(x.id, 0))
            for x in rows]


@router.post("/topics", response_model=TopicAdminOut, status_code=201)
async def create_topic(data: TopicIn, db: AsyncSession = Depends(get_db)):
    await _check_refs(db, data.subject_id, None)
    if not data.position:
        data.position = (await db.scalar(select(func.max(Topic.position)).where(Topic.subject_id == data.subject_id)) or 0) + 1
    x = Topic(**data.model_dump())
    db.add(x)
    await db.commit()
    return TopicAdminOut.model_validate(x, from_attributes=True)


@router.patch("/topics/{tid}", response_model=TopicAdminOut)
async def update_topic(tid: uuid.UUID, data: TopicPatch, db: AsyncSession = Depends(get_db)):
    x = await _get(db, Topic, tid, "topic_not_found")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(x, k, v)
    await db.commit()
    return TopicAdminOut.model_validate(x, from_attributes=True)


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
    origin: str = Query("", pattern="^(manual|import|ai)?$"), cluster_id: uuid.UUID | None = None,
    reported: bool = False, no_skills: bool = False,
    limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0), db: AsyncSession = Depends(get_db),
):
    stmt = select(Task)
    if origin:
        stmt = stmt.where(Task.origin == origin)
    if cluster_id:
        stmt = stmt.where(Task.cluster_id == cluster_id)
    if reported:
        stmt = stmt.where(Task.id.in_(select(TaskReport.task_id).where(TaskReport.status == "new")))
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
    if no_skills:
        rows = [x for x in (await db.scalars(stmt.order_by(Task.created_at.desc()))).all() if not x.skills]
        return TaskListOut(items=await _outs(db, rows[offset:offset + limit]), total=len(rows))
    total = await db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = (await db.scalars(stmt.order_by(Task.created_at.desc()).limit(limit).offset(offset))).all()
    return TaskListOut(items=await _outs(db, rows), total=total)


async def _outs(db: AsyncSession, rows: list[Task]) -> list[TaskAdminOut]:
    ids = [x.id for x in rows]
    counts = dict((await db.execute(select(TaskReport.task_id, func.count()).where(
        TaskReport.task_id.in_(ids), TaskReport.status == "new").group_by(TaskReport.task_id))).all()) if ids else {}
    return [TaskAdminOut.model_validate(x).model_copy(update={"reports": counts.get(x.id, 0)}) for x in rows]


@router.get("/tasks/{tid}", response_model=TaskAdminOut)
async def get_task(tid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    return (await _outs(db, [await _get(db, Task, tid, "task_not_found")]))[0]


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


# ---- CSV import ----

_NUM = re.compile(r"^([AB])(\d{1,2})$", re.IGNORECASE)
# typical CT length per part — difficulty grows with the task number inside its part
_PART_LEN = {"A": 18, "B": 12}
_IMG_EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
_MAX_IMG = 5 * 1024 * 1024


def _difficulty(part: str, n: int) -> int:
    third = _PART_LEN[part] / 3
    return 1 if n <= third else 2 if n <= 2 * third else 3


@router.post("/tasks/import", response_model=list[TaskImportResult])
async def import_tasks(data: TaskImportIn, db: AsyncSession = Depends(get_db)):
    """Bulk-create tasks. Topics are matched by title (created when missing); each row commits independently."""
    await _get(db, Subject, data.subject_id, "subject_not_found")
    known = {x.title.strip().lower(): x for x in await db.scalars(select(Topic).where(Topic.subject_id == data.subject_id))}
    results: list[TaskImportResult] = []
    for i, row in enumerate(data.items):
        try:
            m = _NUM.match(row.number)
            if not m or not int(m.group(2)):
                raise HTTPException(400, t("task_bad_number"))
            part, n = m.group(1).upper(), int(m.group(2))
            topic_id = None
            key = row.topic.lower()
            if key:
                topic = known.get(key)
                if not topic:
                    topic = Topic(subject_id=data.subject_id, title=row.topic[:200],
                                  position=max((x.position for x in known.values()), default=0) + 1)
                    db.add(topic)
                    await db.flush()
                    known[key] = topic
                topic_id = topic.id
            task_in = TaskIn(subject_id=data.subject_id, topic_id=topic_id, part=part, kind=row.kind, text=row.text,
                             image_url=row.image_url, options=row.options, answer=row.answer, solution=row.solution,
                             difficulty=row.difficulty or _difficulty(part, n), points=row.points, source=row.source,
                             is_published=row.is_published, skills=row.skills, option_notes=row.option_notes)
            x = Task(**task_in.model_dump(), origin=row.origin, ai_meta=row.ai_meta)
            db.add(x)
            await db.commit()
            results.append(TaskImportResult(index=i, number=row.number, ok=True, id=x.id, topic_id=topic_id))
        except HTTPException as e:
            await db.rollback()
            results.append(TaskImportResult(index=i, number=row.number, ok=False, error=str(e.detail)))
        except ValidationError as e:
            await db.rollback()
            msg = e.errors()[0].get("msg", "").replace("Value error, ", "")
            results.append(TaskImportResult(index=i, number=row.number, ok=False, error=msg))
    return results


@router.post("/tasks/ai-rewrite", response_model=TaskRewriteOut, dependencies=[Depends(rate_limit(30))])
async def ai_rewrite(data: TaskRewriteIn, db: AsyncSession = Depends(get_db)):
    """Turn a borrowed task into an independent one: new plot and numbers, verified answer, redrawn graph."""
    subject = await _get(db, Subject, data.subject_id, "subject_not_found")
    if not ai_tasks.enabled():
        raise HTTPException(503, t("ai_rewrite_disabled"))
    kind = "short" if data.part == "B" else data.kind
    src = ai_tasks.Source(subject=subject.name, part=data.part, kind=kind, text=data.text,
                          options=[] if kind == "short" else data.options, answer=data.answer, solution=data.solution,
                          topic=data.topic, image_url=data.image_url, hint=data.hint.strip(),
                          topics=await content_ai.topic_titles(db, subject.id), skills=await content_ai.skill_vocab(db, subject.id))
    try:
        with track() as usage:
            res = await ai_tasks.rewrite(src)
    except ai_tasks.RewriteError:
        raise HTTPException(502, t("ai_rewrite_failed"))
    finally:
        await _log_usage(db, usage, "rewrite")
    return TaskRewriteOut(**{k: v for k, v in res.__dict__.items() if k not in ("answer_expr", "params")}, meta=res.meta())


_MAX_PARSE = 20 * 1024 * 1024


@router.post("/tasks/parse-file", response_model=TaskParseFileOut, dependencies=[Depends(rate_limit(20))])
async def parse_file(request: Request):
    """Screenshot, photo or PDF (raw body) — kept for the page-by-page reading below; returns its id and page count."""
    if not ai_tasks.enabled():
        raise HTTPException(503, t("ai_rewrite_disabled"))
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > _MAX_PARSE:
            raise HTTPException(413, t("file_too_large"))
    try:
        fid, pages = await run_in_threadpool(ai_parse.save_file, data)
    except ai_parse.ParseError as e:
        raise HTTPException(400, t(str(e), pages=ai_parse.MAX_PAGES))
    return TaskParseFileOut(file_id=fid, pages=pages)


@router.post("/tasks/parse-file/{fid}/pages/{n}", response_model=TaskParseOut, dependencies=[Depends(rate_limit(120))])
async def parse_page(fid: str, n: int, subject_id: str = Query(max_length=30), solutions: bool = True,
                     db: AsyncSession = Depends(get_db)):
    """Page n (1-based) → tasks: LaTeX text, options, the source's answer/solution, cropped figures."""
    subject = await _get(db, Subject, subject_id, "subject_not_found")
    if not ai_tasks.enabled():
        raise HTTPException(503, t("ai_rewrite_disabled"))
    try:
        data = await run_in_threadpool(ai_parse.read_file, fid)
        pages = await run_in_threadpool(ai_parse.page_count, data)
    except ai_parse.ParseError as e:
        raise HTTPException(404, t(str(e), pages=ai_parse.MAX_PAGES))
    if not 1 <= n <= pages:
        raise HTTPException(404, t("parse_file_expired"))
    try:
        with track() as usage:
            res = await ai_parse.parse_page(data, n - 1, pages, subject.name, solutions)
    except (httpx.HTTPError, KeyError, ValueError, ai_parse.ParseError, ai_tasks.RewriteError):
        log.exception("parse page failed")
        raise HTTPException(502, t("parse_failed"))
    finally:
        await _log_usage(db, usage, "parse")
    return TaskParseOut(tasks=[x.__dict__ for x in res])


@router.post("/tasks/ai-complete", response_model=TaskCompleteOut, dependencies=[Depends(rate_limit(60))])
async def ai_complete(data: TaskCompleteIn, db: AsyncSession = Depends(get_db)):
    """A parsed task: the AI solves it — fills in a missing answer (checked by the blind solver) or checks the given
    one, writes a missing solution, picks topic/skills/difficulty and distractor notes."""
    subject = await _get(db, Subject, data.subject_id, "subject_not_found")
    if not ai_tasks.enabled():
        raise HTTPException(503, t("ai_rewrite_disabled"))
    options = [o for o in data.options if o.strip()] if data.kind != "short" else []
    src = ai_tasks.Source(subject=subject.name, part="A" if options else "B", kind=data.kind if options else "short",
                          text=data.text, options=options, answer=data.answer, solution=data.solution.strip(),
                          topic=data.topic.strip(), topics=await content_ai.topic_titles(db, subject.id),
                          skills=await content_ai.skill_vocab(db, subject.id))
    try:
        with track() as usage:
            res = await ai_parse.complete(src, data.figure_note.strip())
    except ai_tasks.RewriteError:
        raise HTTPException(502, t("ai_complete_failed"))
    finally:
        await _log_usage(db, usage, "complete")
    return TaskCompleteOut(**res.__dict__, meta=res.meta())


async def _log_usage(db: AsyncSession, usage, kind: str, task_id: uuid.UUID | None = None) -> None:
    if usage.calls:
        db.add(usage_row(usage, kind, None, task_id))
        await db.commit()


@router.post("/tasks/{tid}/classify", response_model=TaskAdminOut, dependencies=[Depends(rate_limit(60))])
async def classify_task(tid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    """AI tagging of a saved task: topic (matched or created), skills, difficulty, distractor notes."""
    x = await _get(db, Task, tid, "task_not_found")
    if not ai_tasks.enabled():
        raise HTTPException(503, t("ai_rewrite_disabled"))
    try:
        with track() as usage:
            c = await ai_tasks.classify(await content_ai.source_for(db, x))
    except ai_tasks.RewriteError:
        raise HTTPException(502, t("ai_rewrite_failed"))
    finally:
        await _log_usage(db, usage, "classify", tid)
    topic = await content_ai.ensure_topic(db, x.subject_id, c.topic) if c.topic else None
    x.topic_id = topic.id if topic else x.topic_id
    x.skills, x.difficulty = c.skills or x.skills, c.difficulty
    if c.option_notes and not any(x.option_notes or []):
        x.option_notes = c.option_notes
    await db.commit()
    await db.refresh(x)
    return (await _outs(db, [x]))[0]


@router.post("/tasks/{tid}/analog", response_model=AnalogOut, dependencies=[Depends(rate_limit(30))])
async def make_analog(tid: uuid.UUID, data: AnalogIn, db: AsyncSession = Depends(get_db)):
    """One more AI analog of the task, saved as a draft in the task's group (call N times for N analogs)."""
    x = await _get(db, Task, tid, "task_not_found")
    if not ai_tasks.enabled():
        raise HTTPException(503, t("ai_rewrite_disabled"))
    src = await content_ai.source_for(db, x, hint=data.hint.strip(), analogs=True)
    try:
        with track() as usage:
            res = await ai_tasks.rewrite(src)
    except ai_tasks.RewriteError:
        await _log_usage(db, usage, "analog", tid)
        raise HTTPException(502, t("ai_rewrite_failed"))
    new = await content_ai.save_analog(db, x, res, published=False)
    db.add(usage_row(usage, "analog", None, new.id))
    await db.commit()
    await db.refresh(new)
    return AnalogOut(task=(await _outs(db, [new]))[0], status=res.status, notes=res.notes)


# ---- task reports («Ошибка в задаче») ----

@router.get("/reports", response_model=list[ReportAdminOut])
async def reports(status: str = Query("new", pattern="^(new|fixed|rejected|all)$"), db: AsyncSession = Depends(get_db)):
    q = (select(TaskReport, Task.text, Task.subject_id, User.full_name, User.username, User.email)
         .join(Task, Task.id == TaskReport.task_id).join(User, User.id == TaskReport.user_id))
    if status != "all":
        q = q.where(TaskReport.status == status)
    rows = (await db.execute(q.order_by(TaskReport.created_at.desc()).limit(200))).all()
    return [ReportAdminOut(id=r.id, task_id=r.task_id, task_text=text[:300], subject_id=sid,
                           user=name or username or email or "", reason=r.reason, message=r.message, status=r.status,
                           created_at=r.created_at) for r, text, sid, name, username, email in rows]


@router.patch("/reports/{rid}", response_model=ReportAdminOut)
async def update_report(rid: uuid.UUID, data: ReportPatch, db: AsyncSession = Depends(get_db)):
    r = await _get(db, TaskReport, rid, "report_not_found")
    r.status = data.status
    await db.commit()
    task = await db.get(Task, r.task_id)
    user = await db.get(User, r.user_id)
    return ReportAdminOut(id=r.id, task_id=r.task_id, task_text=task.text[:300] if task else "",
                          subject_id=task.subject_id if task else "",
                          user=(user.full_name or user.username or user.email or "") if user else "", reason=r.reason,
                          message=r.message, status=r.status, created_at=r.created_at)


# ---- AI spend ----

@router.get("/ai-usage", response_model=AiUsageOut)
async def ai_usage(days: int = Query(30, ge=1, le=365), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(AiRequest.kind, AiRequest.created_at, AiRequest.prompt_tokens,
                                    AiRequest.completion_tokens, AiRequest.cost_micros)
                             .where(AiRequest.created_at >= now() - timedelta(days=days)))).all()
    acc: dict[str, dict[str, list[int]]] = {"kind": defaultdict(lambda: [0, 0, 0, 0]), "day": defaultdict(lambda: [0, 0, 0, 0])}
    total = [0, 0, 0, 0]
    for kind, at, p, c, cost in rows:
        for key, bucket in ((kind, acc["kind"]), (at.date().isoformat(), acc["day"])):
            v = bucket[key]
            v[0] += 1; v[1] += p; v[2] += c; v[3] += cost  # noqa: E702
        total = [total[0] + 1, total[1] + p, total[2] + c, total[3] + cost]

    def row(key: str, v: list[int]) -> AiUsageRow:
        return AiUsageRow(key=key, requests=v[0], prompt_tokens=v[1], completion_tokens=v[2], cost_usd=round(v[3] / 1e6, 4))

    return AiUsageOut(days=days, total=row("total", total),
                      by_kind=sorted((row(k, v) for k, v in acc["kind"].items()), key=lambda r: -r.cost_usd),
                      by_day=[row(k, v) for k, v in sorted(acc["day"].items())])


@router.post("/tasks/import-image")
async def import_image(data: ImageFetchIn):
    """Download an external image and re-upload it to B2 so tasks never depend on third-party hosts."""
    if not storage.enabled():
        raise HTTPException(503, t("storage_disabled"))
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as c:
            r = await c.get(data.url)
            r.raise_for_status()
    except Exception:
        raise HTTPException(502, t("image_fetch_failed"))
    if len(r.content) > _MAX_IMG:
        raise HTTPException(413, t("file_too_large"))
    ctype = _image_type(r.content)
    if not ctype:
        raise HTTPException(400, t("unsupported_image"))
    key = f"task-images/{uuid.uuid4().hex}.{_IMG_EXT[ctype]}"
    try:
        await storage.put(key, r.content, ctype)
    except Exception:
        raise HTTPException(502, t("storage_failed"))
    return {"url": f"/api/{key}"}


@router.post("/tasks/upload-image")
async def upload_image(request: Request):
    """Direct file upload (paste / drag-and-drop): same storage as images fetched by URL."""
    if not storage.enabled():
        raise HTTPException(503, t("storage_disabled"))
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > _MAX_IMG:
            raise HTTPException(413, t("file_too_large"))
    ctype = _image_type(data)
    if not ctype:
        raise HTTPException(400, t("unsupported_image"))
    key = f"task-images/{uuid.uuid4().hex}.{_IMG_EXT[ctype]}"
    try:
        await storage.put(key, data, ctype)
    except Exception:
        raise HTTPException(502, t("storage_failed"))
    return {"url": f"/api/{key}"}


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


# ---- quotes ----

@router.get("/quotes", response_model=list[QuoteOut])
async def quotes(db: AsyncSession = Depends(get_db)):
    return (await db.scalars(select(Quote).order_by(Quote.position, Quote.created_at))).all()


@router.post("/quotes", response_model=QuoteOut, status_code=201)
async def create_quote(data: QuoteIn, db: AsyncSession = Depends(get_db)):
    x = Quote(**data.model_dump(), position=(await db.scalar(select(func.max(Quote.position))) or 0) + 1)
    db.add(x)
    await db.commit()
    return QuoteOut.model_validate(x)


@router.patch("/quotes/{qid}", response_model=QuoteOut)
async def update_quote(qid: uuid.UUID, data: QuotePatch, db: AsyncSession = Depends(get_db)):
    x = await _get(db, Quote, qid, "quote_not_found")
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(x, k, v)
    await db.commit()
    return QuoteOut.model_validate(x)


@router.delete("/quotes/{qid}", status_code=204)
async def delete_quote(qid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    await db.delete(await _get(db, Quote, qid, "quote_not_found"))
    await db.commit()


# ---- task images (public): stable /api/task-images/* URLs redirect to a presigned B2 URL ----

public = APIRouter(tags=["content"], dependencies=[Depends(rate_limit(300))])


@public.get("/quotes", response_model=list[QuotePublicOut])
async def public_quotes(db: AsyncSession = Depends(get_db)):
    """Active quotes for the site widgets; empty list → the frontend falls back to its built-in set."""
    rows = (await db.execute(select(Quote.text, Quote.author).where(Quote.is_active.is_(True))
                             .order_by(Quote.position, Quote.created_at))).all()
    return [QuotePublicOut(text=text, author=author) for text, author in rows]


@public.get("/task-images/{name}")
async def task_image(name: str):
    if not storage.enabled() or not re.fullmatch(r"[a-f0-9]{32}\.(jpg|png|webp|svg)", name):
        raise HTTPException(404)
    url = await storage.presigned_url(f"task-images/{name}", expires=3600)
    return RedirectResponse(url, 302, headers={"Cache-Control": "private, max-age=300"})
