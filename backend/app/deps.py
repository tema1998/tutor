import uuid

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from . import activity
from .config import get_settings
from .db import get_db
from .i18n import t
from .models import User
from .security import decode_access_token


async def current_user(request: Request, db: AsyncSession = Depends(get_db)) -> User:
    auth = request.headers.get("authorization", "")
    uid = decode_access_token(auth[7:]) if auth.lower().startswith("bearer ") else None
    user = await db.get(User, uuid.UUID(uid)) if uid else None
    if not user and (email := get_settings().dev_email):
        user = await db.scalar(select(User).where(User.email == email, User.is_active))
    if not user or not user.is_active:
        raise HTTPException(401, t("auth_required"))
    await activity.track(user.id)
    return user


async def own_student(db: AsyncSession, user: User, student_id: uuid.UUID | None) -> User:
    """The user themself, or — for a parent — one of their linked children."""
    if student_id is None or student_id == user.id:
        return user
    child = await db.get(User, student_id)
    if not child or child.parent_id != user.id or not child.is_active:
        raise HTTPException(404, t("student_not_found"))
    return child


async def require_admin(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(403, t("forbidden"))
    return user
