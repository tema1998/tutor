import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ..db import get_db
from ..deps import current_user, require_admin
from ..i18n import t
from ..models import ChangelogEntry, Notification, User, now
from ..notifications import changelog_baseline, get_prefs, localized, published, unread_count
from ..ratelimit import rate_limit
from ..schemas import (
    ChangelogAdminOut, ChangelogIn, ChangelogListOut, ChangelogOut, ChangelogPatch, InboxOut, NotificationListOut,
    NotificationOut, NotificationPrefsIn, NotificationPrefsOut,
)
from ..tasks import notifications as tasks

router = APIRouter(tags=["notifications"], dependencies=[Depends(rate_limit(120))])
admin = APIRouter(prefix="/admin/changelog", tags=["admin"], dependencies=[Depends(require_admin), Depends(rate_limit(60))])


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


async def _own(db: AsyncSession, nid: uuid.UUID, user: User) -> Notification:
    n = await db.get(Notification, nid)
    if not n or n.user_id != user.id:
        raise HTTPException(404, t("notification_not_found"))
    return n


@router.get("/me/inbox", response_model=InboxOut)
async def inbox(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Cheap summary for the badge poller: unread notifications and unseen changelog entries."""
    since = changelog_baseline(user, await get_prefs(db, user.id))
    fresh = await db.scalar(
        select(func.count()).select_from(ChangelogEntry).where(published(), ChangelogEntry.published_at > since)
    ) or 0
    return InboxOut(unread=await unread_count(db, user.id), changelog=fresh)


@router.get("/me/notifications", response_model=NotificationListOut)
async def list_notifications(
    limit: int = Query(20, ge=1, le=50), before: datetime | None = None, unread: bool = False,
    user: User = Depends(current_user), db: AsyncSession = Depends(get_db),
):
    stmt = select(Notification).where(Notification.user_id == user.id)
    if before:
        stmt = stmt.where(Notification.created_at < before)
    if unread:
        stmt = stmt.where(Notification.read_at.is_(None))
    rows = (await db.scalars(stmt.order_by(Notification.created_at.desc(), Notification.id).limit(limit + 1))).all()
    return NotificationListOut(
        items=[NotificationOut.model_validate(n) for n in rows[:limit]],
        unread=await unread_count(db, user.id), has_more=len(rows) > limit,
    )


@router.post("/me/notifications/read-all", status_code=204)
async def read_all(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    await db.execute(
        update(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None)).values(read_at=now())
    )
    await db.commit()


@router.post("/me/notifications/{nid}/read", status_code=204)
async def read_one(nid: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    n = await _own(db, nid, user)
    n.read_at = n.read_at or now()
    await db.commit()


@router.delete("/me/notifications/{nid}", status_code=204)
async def delete_one(nid: uuid.UUID, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    await db.delete(await _own(db, nid, user))
    await db.commit()


@router.delete("/me/notifications", status_code=204)
async def clear_read(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    await db.execute(delete(Notification).where(Notification.user_id == user.id, Notification.read_at.is_not(None)))
    await db.commit()


@router.get("/me/notification-settings", response_model=NotificationPrefsOut)
async def notification_settings(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    return await get_prefs(db, user.id)


@router.patch("/me/notification-settings", response_model=NotificationPrefsOut)
async def update_settings(data: NotificationPrefsIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    prefs = await get_prefs(db, user.id, create=True)
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(prefs, k, v)
    await db.commit()
    return prefs


@router.get("/changelog", response_model=ChangelogListOut)
async def changelog(
    limit: int = Query(20, ge=1, le=50), offset: int = Query(0, ge=0),
    user: User = Depends(current_user), db: AsyncSession = Depends(get_db),
):
    since = _aware(changelog_baseline(user, await get_prefs(db, user.id)))
    total = await db.scalar(select(func.count()).select_from(ChangelogEntry).where(published())) or 0
    rows = (await db.scalars(
        select(ChangelogEntry).where(published()).order_by(ChangelogEntry.published_at.desc()).limit(limit).offset(offset)
    )).all()
    items = []
    for e in rows:
        title, body = localized(e)
        items.append(ChangelogOut(
            id=e.id, tag=e.tag, title=title, body=body, published_at=e.published_at, unread=_aware(e.published_at) > since,
        ))
    return ChangelogListOut(items=items, total=total)


@router.post("/changelog/seen", status_code=204)
async def changelog_seen(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    prefs = await get_prefs(db, user.id, create=True)
    prefs.changelog_seen_at = now()
    await db.commit()


async def _entry(db: AsyncSession, eid: uuid.UUID) -> ChangelogEntry:
    e = await db.get(ChangelogEntry, eid)
    if not e:
        raise HTTPException(404, t("changelog_not_found"))
    return e


@admin.get("", response_model=ChangelogListOut)
async def admin_list(
    limit: int = Query(20, ge=1, le=50), offset: int = Query(0, ge=0), db: AsyncSession = Depends(get_db),
):
    total = await db.scalar(select(func.count()).select_from(ChangelogEntry)) or 0
    rows = (await db.scalars(select(ChangelogEntry).order_by(ChangelogEntry.published_at.desc()).limit(limit).offset(offset))).all()
    return ChangelogListOut(items=[ChangelogOut(
        id=e.id, tag=e.tag, title=e.title_ru, body=e.body_ru, published_at=e.published_at, unread=False,
    ) for e in rows], total=total)


@admin.get("/{eid}", response_model=ChangelogAdminOut)
async def admin_get(eid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    return await _entry(db, eid)


@admin.post("", response_model=ChangelogAdminOut, status_code=201)
async def admin_create(data: ChangelogIn, db: AsyncSession = Depends(get_db)):
    e = ChangelogEntry(**data.model_dump(exclude={"notify"}), published_at=now())
    db.add(e)
    await db.flush()
    if data.notify:
        await tasks.changelog_broadcast.defer(db, entry_id=str(e.id), dedup_key=f"changelog:{e.id}")
    await db.commit()
    return e


@admin.patch("/{eid}", response_model=ChangelogAdminOut)
async def admin_update(eid: uuid.UUID, data: ChangelogPatch, db: AsyncSession = Depends(get_db)):
    e = await _entry(db, eid)
    for k, v in data.model_dump(exclude_none=True).items():
        setattr(e, k, v)
    await db.commit()
    return e


@admin.delete("/{eid}", status_code=204)
async def admin_delete(eid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    e = await _entry(db, eid)
    await db.execute(delete(Notification).where(Notification.ref == f"changelog:{e.id}"))
    await db.delete(e)
    await db.commit()
