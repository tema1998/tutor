"""Parents and children: a parent creates accounts for children or links an existing student by invite link,
then sees their progress and pays for their plan."""
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .. import edu
from ..billing import service
from ..config import get_settings
from ..db import get_db
from ..deps import current_user, own_student
from ..edu_schemas import ChildIn, ChildOut, ChildPatch, InviteOut, LinkIn, ParentOut
from ..i18n import t
from ..models import Attempt, RefreshToken, User, now
from ..notifications import notify
from ..ratelimit import rate_limit
from ..schemas import plan_out
from ..security import create_family_token, decode_family_token, hash_password
from .users import erase_user

router = APIRouter(prefix="/family", tags=["family"], dependencies=[Depends(rate_limit(120))])


def _name(u: User) -> str:
    return u.full_name or u.username or u.email or ""


async def require_parent(user: User = Depends(current_user)) -> User:
    if user.role != "parent":
        raise HTTPException(403, t("parents_only"))
    return user


async def _child_out(db: AsyncSession, c: User) -> ChildOut:
    sub = await service.get_subscription(db, c.id)
    plan = service.effective_plan(sub)
    rows = (await db.execute(select(Attempt.correct, Attempt.created_at).where(
        Attempt.user_id == c.id, Attempt.created_at >= now() - timedelta(days=7)))).all()
    last = await db.scalar(select(func.max(Attempt.created_at)).where(Attempt.user_id == c.id))
    return ChildOut(
        id=c.id, full_name=c.full_name, username=c.username, email=c.email, managed=c.email is None,
        created_at=c.created_at, last_active=last and edu.aware(last), plan=plan_out(plan),
        plan_until=service.aware(sub.current_period_end) if sub and not plan.is_free else None,
        week=len(rows), accuracy=sum(ok for ok, _ in rows) / len(rows) if rows else None,
    )


async def _children_count(db: AsyncSession, parent: User) -> int:
    return await db.scalar(select(func.count()).select_from(User).where(User.parent_id == parent.id)) or 0


@router.get("/children", response_model=list[ChildOut])
async def children(user: User = Depends(require_parent), db: AsyncSession = Depends(get_db)):
    rows = (await db.scalars(select(User).where(User.parent_id == user.id).order_by(User.created_at))).all()
    return [await _child_out(db, c) for c in rows]


@router.post("/children", response_model=ChildOut, status_code=201, dependencies=[Depends(rate_limit(10, 600))])
async def create_child(data: ChildIn, user: User = Depends(require_parent), db: AsyncSession = Depends(get_db)):
    s = get_settings()
    if await _children_count(db, user) >= s.max_children:
        raise HTTPException(400, t("children_limit", limit=s.max_children))
    if await db.scalar(select(User.id).where(User.username == data.username)):
        raise HTTPException(409, t("username_taken"))
    child = User(
        email=None, username=data.username, full_name=data.full_name.strip(), password_hash=hash_password(data.password),
        role="student", parent_id=user.id, email_verified=True, consent_version=s.terms_version,
    )
    db.add(child)
    await db.commit()
    return await _child_out(db, child)


@router.patch("/children/{cid}", response_model=ChildOut)
async def update_child(cid: uuid.UUID, data: ChildPatch, user: User = Depends(require_parent), db: AsyncSession = Depends(get_db)):
    child = await own_student(db, user, cid)
    if data.full_name is not None:
        child.full_name = data.full_name.strip()
    if data.password is not None:
        if not child.username:  # children with their own email manage their password themselves
            raise HTTPException(400, t("child_own_account"))
        child.password_hash = hash_password(data.password)
        await db.execute(update(RefreshToken).where(RefreshToken.user_id == child.id).values(revoked=True))
    await db.commit()
    return await _child_out(db, child)


@router.delete("/children/{cid}", status_code=204)
async def remove_child(cid: uuid.UUID, user: User = Depends(require_parent), db: AsyncSession = Depends(get_db)):
    """Accounts the parent created are deleted; children with their own account are only unlinked."""
    child = await own_student(db, user, cid)
    if child.email is None:
        await erase_user(db, child)
    else:
        child.parent_id = None
    await db.commit()


@router.post("/invite", response_model=InviteOut, dependencies=[Depends(rate_limit(10, 600))])
async def invite(user: User = Depends(current_user)):
    if user.role != "student":
        raise HTTPException(403, t("students_only"))
    token, exp = create_family_token(str(user.id))
    return InviteOut(url=f"{get_settings().public_url.rstrip('/')}/family/link?token={token}", token=token, expires_at=exp)


@router.post("/link", response_model=ChildOut, dependencies=[Depends(rate_limit(10, 600))])
async def link(data: LinkIn, user: User = Depends(require_parent), db: AsyncSession = Depends(get_db)):
    sid = decode_family_token(data.token)
    try:
        child = await db.get(User, uuid.UUID(sid)) if sid else None
    except ValueError:
        child = None
    if not child or not child.is_active or child.role != "student" or child.id == user.id:
        raise HTTPException(400, t("invite_invalid"))
    if child.parent_id and child.parent_id != user.id:
        raise HTTPException(409, t("invite_already_linked"))
    if child.parent_id != user.id:
        limit = get_settings().max_children
        if await _children_count(db, user) >= limit:
            raise HTTPException(400, t("children_limit", limit=limit))
        child.parent_id = user.id
        await notify(db, user, "child_linked", kind="system", link="/app/family", name=_name(child))
        await notify(db, child, "parent_linked", kind="system", link="/app", name=_name(user))
        await db.commit()
    return await _child_out(db, child)


@router.get("/parent", response_model=ParentOut | None)
async def parent(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    p = await db.get(User, user.parent_id) if user.parent_id else None
    return ParentOut(full_name=p.full_name, email=p.email) if p else None


@router.delete("/parent", status_code=204)
async def unlink_parent(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """A student with their own account may leave the family; accounts created by a parent cannot."""
    if user.parent_id and user.email is None:
        raise HTTPException(400, t("child_managed"))
    user.parent_id = None
    await db.commit()
