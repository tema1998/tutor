import uuid
from datetime import timedelta

from sqlalchemy import delete, select

from .. import mail
from ..config import get_settings
from ..db import SessionLocal
from ..i18n import t
from ..models import ChangelogEntry, Notification, NotificationPrefs, User, now
from ..notifications import excerpt, localized
from ..queue import Queue, default
from .email import emails

inbox = Queue("notifications", max_attempts=5, timeout=600, retry_delay=30)
BATCH = 500
KEEP_READ_DAYS, KEEP_ANY_DAYS = 90, 365


@inbox.task(name="notifications.changelog_broadcast")
async def changelog_broadcast(entry_id: str) -> None:
    """Fan a changelog entry out to every active user, in batches; safe to re-run (refs are unique per user)."""
    ref = f"changelog:{entry_id}"
    async with SessionLocal() as db:
        entry = await db.get(ChangelogEntry, uuid.UUID(entry_id))
        if not entry:
            return
        last: uuid.UUID | None = None
        while True:
            stmt = (
                select(User, NotificationPrefs).outerjoin(NotificationPrefs, NotificationPrefs.user_id == User.id)
                .where(User.is_active.is_(True), User.email_verified.is_(True)).order_by(User.id).limit(BATCH)
            )
            rows = (await db.execute(stmt.where(User.id > last) if last else stmt)).all()
            if not rows:
                break
            ids = [u.id for u, _ in rows]
            have = set(await db.scalars(select(Notification.user_id).where(Notification.ref == ref, Notification.user_id.in_(ids))))
            for user, prefs in rows:
                if (prefs is None or prefs.product_inapp) and user.id not in have:
                    title, body = localized(entry, user.locale)
                    db.add(Notification(
                        user_id=user.id, kind="product", title=title[:200], body=excerpt(body), link="/app/changelog", ref=ref,
                    ))
                if prefs is not None and prefs.product_email:
                    await changelog_email.defer(db, dedup_key=f"{ref}:{user.id}", user_id=str(user.id), entry_id=entry_id)
            await db.commit()
            last = ids[-1]


@emails.task(name="email.changelog")
async def changelog_email(user_id: str, entry_id: str) -> None:
    async with SessionLocal() as db:
        user = await db.get(User, uuid.UUID(user_id))
        entry = await db.get(ChangelogEntry, uuid.UUID(entry_id))
        prefs = await db.get(NotificationPrefs, uuid.UUID(user_id))
    if not user or not user.email or not entry or not user.is_active or not (prefs and prefs.product_email):
        return
    s = get_settings()
    base = s.public_url.rstrip("/")
    title, body = localized(entry, user.locale)
    kw = {"app": s.app_name, "title": title, "body": body, "link": f"{base}/app/changelog", "settings": f"{base}/app/settings"}
    await mail.send_text(user.email, t("email_changelog_subject", user.locale, **kw), t("email_changelog_body", user.locale, **kw))


@default.task(name="notifications.cleanup", every=timedelta(hours=6), max_attempts=3)
async def cleanup() -> None:
    async with SessionLocal() as db:
        await db.execute(delete(Notification).where(
            Notification.read_at.is_not(None), Notification.read_at < now() - timedelta(days=KEEP_READ_DAYS),
        ))
        await db.execute(delete(Notification).where(Notification.created_at < now() - timedelta(days=KEEP_ANY_DAYS)))
        await db.commit()
