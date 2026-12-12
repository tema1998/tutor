"""In-app notifications.

    await notify(db, user, "password_changed", kind="security", link="/app/settings")
    await db.commit()

`key` points to `notif_<key>_title` / `notif_<key>_body` in i18n.MESSAGES; text is rendered in the user's
language when the notification is created. Pass `ref` to make a notification idempotent per user.
"""
import uuid
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .config import get_settings
from .i18n import t
from .models import ChangelogEntry, Notification, NotificationPrefs, User, now


async def notify(
    db: AsyncSession, user: User, key: str, *, kind: str = "system", link: str = "", ref: str | None = None, **kw,
) -> None:
    kw = {"app": get_settings().app_name, **kw}
    db.add(Notification(
        user_id=user.id, kind=kind, link=link, ref=ref,
        title=t(f"notif_{key}_title", user.locale, **kw), body=t(f"notif_{key}_body", user.locale, **kw),
    ))


async def unread_count(db: AsyncSession, user_id: uuid.UUID) -> int:
    q = select(func.count()).select_from(Notification).where(Notification.user_id == user_id, Notification.read_at.is_(None))
    return await db.scalar(q) or 0


async def get_prefs(db: AsyncSession, user_id: uuid.UUID, *, create: bool = False) -> NotificationPrefs:
    prefs = await db.get(NotificationPrefs, user_id)
    if prefs is None:
        prefs = NotificationPrefs(user_id=user_id, product_inapp=True, product_email=False)
        if create:
            db.add(prefs)
    return prefs


def changelog_baseline(user: User, prefs: NotificationPrefs) -> datetime:
    """Entries published after this moment are "new" for the user; newcomers don't inherit the whole history."""
    return prefs.changelog_seen_at or user.created_at


def published():
    return ChangelogEntry.published_at <= now()


def localized(entry: ChangelogEntry, lang: str) -> tuple[str, str]:
    if lang == "en" and entry.title_en:
        return entry.title_en, entry.body_en or entry.body_ru
    return entry.title_ru, entry.body_ru


def excerpt(text: str, limit: int = 180) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"
