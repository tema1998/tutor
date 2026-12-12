import uuid

from fastapi import Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from . import activity
from .db import get_db
from .i18n import t
from .models import User
from .security import decode_access_token


async def current_user(request: Request, db: AsyncSession = Depends(get_db)) -> User:
    auth = request.headers.get("authorization", "")
    uid = decode_access_token(auth[7:]) if auth.lower().startswith("bearer ") else None
    user = await db.get(User, uuid.UUID(uid)) if uid else None
    if not user or not user.is_active:
        raise HTTPException(401, t("auth_required"))
    await activity.track(user.id)
    return user


async def require_admin(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(403, t("forbidden"))
    return user
