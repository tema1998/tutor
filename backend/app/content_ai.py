"""Glue between the content DB and the AI pipeline: task → Source, topic/skill vocabulary, saving analogs."""
import uuid
from collections import Counter

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .ai_tasks import Result, Source
from .i18n import t
from .models import Mistake, Subject, Task, Topic


async def topic_titles(db: AsyncSession, subject_id: str) -> list[str]:
    return list(await db.scalars(select(Topic.title).where(Topic.subject_id == subject_id).order_by(Topic.position)))


async def skill_vocab(db: AsyncSession, subject_id: str, limit: int = 80) -> list[str]:
    """Most used skill tags of the subject — the model reuses them instead of inventing synonyms."""
    c: Counter[str] = Counter()
    for skills in await db.scalars(select(Task.skills).where(Task.subject_id == subject_id)):
        c.update(skills or [])
    return [s for s, _ in c.most_common(limit)]


async def ensure_topic(db: AsyncSession, subject_id: str, title: str) -> Topic | None:
    """Topic by title (case-insensitive), created at the end of the list when missing."""
    title = title.strip()[:200]
    if not title:
        return None
    topic = await db.scalar(select(Topic).where(Topic.subject_id == subject_id, func.lower(Topic.title) == title.lower()))
    if not topic:
        pos = await db.scalar(select(func.max(Topic.position)).where(Topic.subject_id == subject_id)) or 0
        topic = Topic(subject_id=subject_id, title=title, position=pos + 1)
        db.add(topic)
        await db.flush()
    return topic


async def cluster_texts(db: AsyncSession, task: Task) -> list[str]:
    if not task.cluster_id:
        return []
    rows = await db.scalars(select(Task.text).where(Task.cluster_id == task.cluster_id, Task.id != task.id)
                            .order_by(Task.created_at.desc()).limit(6))
    return list(rows)


async def source_for(db: AsyncSession, task: Task, hint: str = "", analogs: bool = False) -> Source:
    subject = await db.get(Subject, task.subject_id)
    topic = await db.get(Topic, task.topic_id) if task.topic_id else None
    return Source(subject=subject.name if subject else task.subject_id, part=task.part, kind=task.kind, text=task.text,
                  options=list(task.options), answer=list(task.answer), solution=task.solution,
                  topic=topic.title if topic else "", image_url=task.image_url, hint=hint,
                  topics=await topic_titles(db, task.subject_id), skills=await skill_vocab(db, task.subject_id),
                  avoid=await cluster_texts(db, task) + [task.text] if analogs else [])


async def save_analog(db: AsyncSession, proto: Task, res: Result, published: bool, ai_topic: bool = True) -> Task:
    """Store an AI analog in the prototype's group (the group is created on first use). `ai_topic=False` keeps the
    prototype's topic (student-triggered generation must not create topics)."""
    if not proto.cluster_id:
        proto.cluster_id = proto.id
        for m in await db.scalars(select(Mistake).where(Mistake.task_id == proto.id)):
            m.cluster_id = proto.id
    topic = await ensure_topic(db, proto.subject_id, res.topic) if res.topic and ai_topic else None
    x = Task(id=uuid.uuid4(), subject_id=proto.subject_id, topic_id=topic.id if topic else proto.topic_id, part=proto.part,
             kind=res.kind, text=res.text, image_url=res.image_url, options=res.options, answer=res.answer,
             solution=res.solution, difficulty=res.difficulty or proto.difficulty, points=proto.points,
             source=t("ai_task_source"), is_published=published, skills=res.skills or list(proto.skills or []),
             cluster_id=proto.cluster_id, origin="ai", option_notes=res.option_notes, ai_meta=res.meta())
    db.add(x)
    await db.flush()  # the task row must exist before AiRequest rows reference it
    return x
