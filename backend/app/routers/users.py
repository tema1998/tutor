import time
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .. import storage
from ..config import get_settings
from ..db import get_db
from ..deps import current_user
from ..i18n import t
from ..notifications import notify
from ..ratelimit import rate_limit
from ..models import Attempt, ExamSession, Feedback, Payment, RefreshToken, Subscription, User
from ..tasks import email as email_tasks
from ..schemas import DeleteAccountIn, EmailChangeIn, FeedbackIn, PasswordChangeIn, ProfileIn, UserOut, user_out
from ..security import hash_password, verify_password

router = APIRouter(prefix="/me", tags=["me"], dependencies=[Depends(rate_limit(120))])


async def detach_billing(db: AsyncSession, user_id: uuid.UUID) -> None:
    """Drop the subscription (and saved card token); payments stay for accounting, without a link to the person.
    Cards this user saved for a child's subscription are forgotten too."""
    await db.execute(delete(Subscription).where(Subscription.user_id == user_id))
    await db.execute(update(Subscription).where(Subscription.payer_id == user_id).values(
        payer_id=None, card_token=None, card_last4="", card_brand="", auto_renew=False,
    ))
    await db.execute(update(Payment).where(Payment.user_id == user_id).values(user_id=None))
    await db.execute(update(Payment).where(Payment.payer_id == user_id).values(payer_id=None))


async def erase_user(db: AsyncSession, user: User) -> None:
    """Physically delete an account. Accounts a parent created for a child (no own email) go with the parent;
    children with their own account are just unlinked."""
    managed = (await db.scalars(select(User).where(User.parent_id == user.id, User.email.is_(None)))).all()
    await db.execute(update(User).where(User.parent_id == user.id, User.email.is_not(None)).values(parent_id=None))
    for u in [*managed, user]:
        await db.execute(delete(RefreshToken).where(RefreshToken.user_id == u.id))
        await db.execute(delete(Feedback).where(Feedback.user_id == u.id))
        await db.execute(delete(Attempt).where(Attempt.user_id == u.id))
        await db.execute(delete(ExamSession).where(ExamSession.user_id == u.id))
        await detach_billing(db, u.id)
        await db.delete(u)
        await storage.delete(f"avatars/{u.id}")


@router.get("", response_model=UserOut)
async def me(user: User = Depends(current_user)):
    return user_out(user)


@router.patch("", response_model=UserOut)
async def update_profile(data: ProfileIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    if data.full_name is not None:
        user.full_name = data.full_name.strip()
    if data.role is not None and data.role != user.role:
        if data.role == "parent" and user.parent_id:
            raise HTTPException(400, t("role_has_parent"))
        if data.role == "student" and await db.scalar(select(User.id).where(User.parent_id == user.id).limit(1)):
            raise HTTPException(400, t("role_has_children"))
        user.role = data.role
    await db.commit()
    return user_out(user)


@router.post("/password", status_code=204, dependencies=[Depends(rate_limit(5))])
async def change_password(data: PasswordChangeIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    if user.password_hash and not verify_password(data.current_password, user.password_hash):
        raise HTTPException(400, t("wrong_current_password"))
    user.password_hash = hash_password(data.new_password)
    await db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id).values(revoked=True))
    await notify(db, user, "password_changed", kind="security", link="/app/settings")
    await db.commit()


@router.post("/email", dependencies=[Depends(rate_limit(5, 600))])
async def change_email(data: EmailChangeIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    if user.password_hash and not verify_password(data.password, user.password_hash):
        raise HTTPException(400, t("wrong_password"))
    new_email = data.new_email.lower()
    if new_email == user.email:
        raise HTTPException(400, t("email_same"))
    other = await db.scalar(select(User).where(User.email == new_email))
    if other and (other.email_verified or not other.password_hash):
        raise HTTPException(409, t("email_taken"))
    await email_tasks.send_email_change.defer(db, user_id=str(user.id), new_email=new_email)
    await db.commit()
    return {"detail": t("email_change_sent")}


@router.get("/export")
async def export_data(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    """Right of access / portability (Law of the Republic of Belarus No. 99-Z)."""
    sessions = (await db.scalars(select(RefreshToken).where(RefreshToken.user_id == user.id))).all()
    sub = await db.scalar(select(Subscription).where(Subscription.user_id == user.id))
    payments = (await db.scalars(select(Payment).where(Payment.user_id == user.id).order_by(Payment.created_at))).all()
    attempts = (await db.scalars(select(Attempt).where(Attempt.user_id == user.id).order_by(Attempt.created_at))).all()
    exams = (await db.scalars(select(ExamSession).where(ExamSession.user_id == user.id).order_by(ExamSession.started_at))).all()
    children = (await db.scalars(select(User).where(User.parent_id == user.id))).all()
    return {
        "id": str(user.id), "email": user.email, "username": user.username, "role": user.role,
        "full_name": user.full_name, "email_verified": user.email_verified, "google_linked": bool(user.google_sub),
        "parent_id": user.parent_id and str(user.parent_id),
        "children": [{"id": str(c.id), "full_name": c.full_name, "username": c.username} for c in children],
        "attempts": [{"task_id": str(a.task_id), "subject": a.subject_id, "source": a.source, "answer": a.answer,
                      "correct": a.correct, "created_at": a.created_at} for a in attempts],
        "exams": [{"title": e.title, "subject": e.subject_id, "started_at": e.started_at, "finished_at": e.finished_at,
                   "score": e.score, "answers": e.answers} for e in exams],
        "created_at": user.created_at, "last_login_at": user.last_login_at,
        "consent_version": user.consent_version, "consent_at": user.consent_at,
        "sessions": [{"user_agent": t.user_agent, "created_at": t.created_at, "revoked": t.revoked} for t in sessions],
        "subscription": sub and {
            "plan": sub.plan, "status": sub.status, "current_period_end": sub.current_period_end,
            "auto_renew": sub.auto_renew, "card_last4": sub.card_last4, "card_brand": sub.card_brand,
        },
        "payments": [{
            "id": str(p.id), "plan": p.plan, "kind": p.kind, "amount": p.amount, "currency": p.currency,
            "status": p.status, "created_at": p.created_at, "paid_at": p.paid_at, "card_last4": p.card_last4,
        } for p in payments],
    }


@router.delete("", status_code=204, dependencies=[Depends(rate_limit(5))])
async def delete_account(
    data: DeleteAccountIn, response: Response, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)
):
    """Right to erasure / consent withdrawal. Physically deletes personal data."""
    if user.password_hash and not verify_password(data.password, user.password_hash):
        raise HTTPException(400, t("wrong_password"))
    await erase_user(db, user)
    await db.commit()
    response.delete_cookie("refresh_token", path="/api/auth")


@router.post("/feedback", status_code=201, dependencies=[Depends(rate_limit(5, 600))])
async def send_feedback(data: FeedbackIn, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    email = user.email or (parent.email if user.parent_id and (parent := await db.get(User, user.parent_id)) else None)
    db.add(Feedback(user_id=user.id, email=email or user.username or "", category=data.category, message=data.message, page=data.page))
    await db.commit()
    return {"ok": True}


def _image_type(b: bytes) -> str | None:
    if b.startswith(bytes.fromhex("ffd8ff")):
        return "image/jpeg"
    if b.startswith(bytes.fromhex("89504e470d0a1a0a")):
        return "image/png"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "image/webp"
    return None


@router.put("/avatar", response_model=UserOut, dependencies=[Depends(rate_limit(10, 600))])
async def upload_avatar(request: Request, user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    if not storage.enabled():
        raise HTTPException(503, t("storage_disabled"))
    limit = get_settings().max_avatar_bytes
    data = b""
    async for chunk in request.stream():
        data += chunk
        if len(data) > limit:
            raise HTTPException(413, t("file_too_large"))
    ctype = _image_type(data)
    if not ctype:
        raise HTTPException(400, t("unsupported_image"))
    try:
        await storage.put(f"avatars/{user.id}", data, ctype)
    except Exception:
        raise HTTPException(502, t("storage_failed"))
    user.avatar_url = f"/api/avatars/{user.id}?v={int(time.time())}"
    await db.commit()
    return user_out(user)


@router.delete("/avatar", response_model=UserOut)
async def delete_avatar(user: User = Depends(current_user), db: AsyncSession = Depends(get_db)):
    await storage.delete(f"avatars/{user.id}")
    user.avatar_url = None
    await db.commit()
    return user_out(user)


public = APIRouter(tags=["me"], dependencies=[Depends(rate_limit(300))])


@public.get("/avatars/{uid}")
async def avatar(uid: uuid.UUID, db: AsyncSession = Depends(get_db)):
    user = await db.get(User, uid)
    if not storage.enabled() or not user or not (user.avatar_url or "").startswith("/api/avatars/"):
        raise HTTPException(404)
    url = await storage.presigned_url(f"avatars/{uid}")
    return RedirectResponse(url, 302, headers={"Cache-Control": "private, max-age=120"})
