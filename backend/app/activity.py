"""Daily activity tracking: at most one DB write per user per UTC day per process."""
import uuid
from datetime import date

from sqlalchemy.exc import IntegrityError

from .db import SessionLocal
from .models import UserActivity, now

_seen: set[uuid.UUID] = set()
_seen_day: date | None = None


def today() -> date:
    return now().date()


async def track(user_id: uuid.UUID) -> None:
    global _seen_day
    day = today()
    if day != _seen_day:
        _seen.clear()
        _seen_day = day
    if user_id in _seen:
        return
    async with SessionLocal() as db:  # own session: never touches the request's transaction
        if not await db.get(UserActivity, (user_id, day)):
            db.add(UserActivity(user_id=user_id, day=day))
            try:
                await db.commit()
            except IntegrityError:  # another process recorded it first
                pass
    _seen.add(user_id)
