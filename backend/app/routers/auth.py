import logging
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from google.auth.transport import requests as g_requests
from google.oauth2 import id_token
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..db import get_db
from ..i18n import t
from ..models import RefreshToken, User, now
from ..notifications import notify
from ..ratelimit import client_ip, rate_limit
from ..tasks import email as email_tasks
from ..schemas import EmailIn, GoogleIn, LoginIn, RefreshIn, RegisterIn, ResetIn, TokenOut, VerifyIn, user_out
from ..security import (
    create_access_token, decode_email_change_token, decode_email_token, decode_reset_token, email_fingerprint_ok,
    hash_password, hash_token, new_refresh_token, reset_fingerprint_ok, verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"], dependencies=[Depends(rate_limit(30))])
COOKIE = "refresh_token"
log = logging.getLogger("security")


def _aware(d: datetime | None) -> datetime | None:
    return d if d is None or d.tzinfo else d.replace(tzinfo=timezone.utc)


def _is_admin(user: User) -> bool:
    s = get_settings()
    return bool(s.admin_email and user.email == s.admin_email.lower())


async def _revoke_all(db: AsyncSession, user_id: uuid.UUID) -> None:
    await db.execute(update(RefreshToken).where(RefreshToken.user_id == user_id).values(revoked=True))
DUMMY_HASH = hash_password("dummy-password-1")


async def _issue(db: AsyncSession, user: User, request: Request, response: Response) -> TokenOut:
    s = get_settings()
    raw, hashed = new_refresh_token()
    await db.execute(delete(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.expires_at < now()).execution_options(synchronize_session=False))
    active = (await db.scalars(
        select(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked.is_(False))
        .order_by(RefreshToken.created_at.desc())
    )).all()
    for old in active[s.max_sessions - 1:]:
        old.revoked = True
    db.add(RefreshToken(
        user_id=user.id, token_hash=hashed, user_agent=request.headers.get("user-agent", "")[:300],
        expires_at=now() + timedelta(days=s.refresh_token_days),
    ))
    user.last_login_at = now()
    await db.commit()
    response.set_cookie(
        COOKIE, raw, max_age=s.refresh_token_days * 86400, httponly=True,
        secure=s.cookie_secure, samesite="strict", path="/api/auth",
    )
    return TokenOut(access_token=create_access_token(str(user.id)), refresh_token=raw, user=user_out(user))


@router.post("/register", status_code=201, dependencies=[Depends(rate_limit(5))])
async def register(data: RegisterIn, db: AsyncSession = Depends(get_db)):
    if not data.accept_terms:
        raise HTTPException(400, t("consent_needed"))
    email = data.email.lower()
    s = get_settings()
    user = await db.scalar(select(User).where(User.email == email))
    if user is not None:
        if user.email_verified or not user.password_hash:
            raise HTTPException(409, t("email_taken"))
        user.password_hash = hash_password(data.password)
        user.role = data.role
    else:
        user = User(
            email=email, password_hash=hash_password(data.password), full_name="", role=data.role,
            consent_version=s.terms_version,
        )
        db.add(user)
        await db.flush()
    await email_tasks.send_verification.defer(db, user_id=str(user.id))
    await db.commit()
    return {"detail": t("verification_sent")}


@router.post("/verify-email", response_model=TokenOut)
async def verify_email(data: VerifyIn, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    uid = decode_email_token(data.token)
    user = await db.get(User, uuid.UUID(uid)) if uid else None
    if not user or not user.is_active or user.email_verified:
        raise HTTPException(400, t("link_invalid"))
    user.email_verified = True
    user.is_admin = user.is_admin or _is_admin(user)
    await notify(db, user, "welcome", link="/app", ref="welcome")
    return await _issue(db, user, request, response)


@router.post("/confirm-email-change", response_model=TokenOut, dependencies=[Depends(rate_limit(10))])
async def confirm_email_change(data: VerifyIn, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    dec = decode_email_change_token(data.token)
    try:
        user = await db.get(User, uuid.UUID(dec[0])) if dec else None
    except ValueError:
        user = None
    if not user or not user.is_active or not email_fingerprint_ok(user.email, dec[2]):
        raise HTTPException(400, t("link_invalid"))
    new_email = dec[1]
    other = await db.scalar(select(User).where(User.email == new_email))
    if other:
        if other.email_verified or not other.password_hash:
            raise HTTPException(409, t("email_taken"))
        # unconfirmed pre-registration: its owner never proved control of the address, we just did
        await db.delete(other)
        await db.flush()
    old_email, user.email, user.email_verified = user.email, new_email, True
    await _revoke_all(db, user.id)
    await email_tasks.send_email_changed.defer(db, old_email=old_email, new_email=new_email, lang=user.locale)
    log.warning("email_changed user=%s ip=%s", user.id, client_ip(request))
    return await _issue(db, user, request, response)


@router.post("/resend-verification", dependencies=[Depends(rate_limit(3))])
async def resend_verification(data: EmailIn, db: AsyncSession = Depends(get_db)):
    user = await db.scalar(select(User).where(User.email == data.email.lower()))
    if user and user.password_hash and not user.email_verified and user.is_active:
        await email_tasks.send_verification.defer(db, user_id=str(user.id))
        await db.commit()
    return {"detail": t("email_sent_if_exists")}


@router.post("/forgot-password", dependencies=[Depends(rate_limit(3))])
async def forgot_password(data: EmailIn, db: AsyncSession = Depends(get_db)):
    user = await db.scalar(select(User).where(User.email == data.email.lower()))
    if user and user.email_verified and user.is_active:
        await email_tasks.send_password_reset.defer(db, user_id=str(user.id))
        await db.commit()
    return {"detail": t("email_sent_if_exists")}


@router.post("/reset-password", status_code=204, dependencies=[Depends(rate_limit(10))])
async def reset_password(data: ResetIn, request: Request, db: AsyncSession = Depends(get_db)):
    dec = decode_reset_token(data.token)
    try:
        user = await db.get(User, uuid.UUID(dec[0])) if dec else None
    except ValueError:
        user = None
    if not user or not user.is_active or not reset_fingerprint_ok(user.password_hash, dec[1]):
        raise HTTPException(400, t("link_invalid"))
    user.password_hash = hash_password(data.new_password)
    user.failed_logins, user.locked_until = 0, None
    await _revoke_all(db, user.id)
    await db.commit()
    log.warning("password_reset user=%s ip=%s", user.id, client_ip(request))


@router.post("/login", response_model=TokenOut, dependencies=[Depends(rate_limit(10))])
async def login(data: LoginIn, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    s = get_settings()
    ident = data.email.strip().lower()
    user = await db.scalar(select(User).where(User.email == ident if "@" in ident else User.username == ident))
    ok = verify_password(data.password, user.password_hash if user else DUMMY_HASH)
    if user and (lock := _aware(user.locked_until)) and lock > now():
        log.warning("login_locked user=%s ip=%s", user.id, client_ip(request))
        raise HTTPException(429, t("too_many_attempts"))
    if not user or not ok or not user.is_active:
        if user:
            user.failed_logins += 1
            if user.failed_logins >= s.max_failed_logins:
                user.failed_logins, user.locked_until = 0, now() + timedelta(minutes=s.lockout_minutes)
                log.warning("account_locked user=%s ip=%s", user.id, client_ip(request))
            await db.commit()
        log.info("login_failed ip=%s", client_ip(request))
        raise HTTPException(401, t("invalid_credentials"))
    user.failed_logins, user.locked_until = 0, None
    if not user.email_verified:
        await db.commit()
        raise HTTPException(403, t("verify_email_first"))
    return await _issue(db, user, request, response)


@router.post("/google", response_model=TokenOut, dependencies=[Depends(rate_limit(20))])
async def google(data: GoogleIn, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    s = get_settings()
    if not s.google_client_id:
        raise HTTPException(503, t("google_disabled"))
    try:
        info = await run_in_threadpool(
            id_token.verify_oauth2_token, data.credential, g_requests.Request(), s.google_client_id
        )
    except ValueError:
        raise HTTPException(401, t("google_token_invalid"))
    if not info.get("email_verified"):
        raise HTTPException(401, t("google_email_unverified"))
    email = info["email"].lower()
    # the linked account wins: after an email change the old address may belong to someone else
    user = await db.scalar(select(User).where(User.google_sub == info["sub"])) \
        or await db.scalar(select(User).where(User.email == email))
    if user is None:
        if not data.accept_terms:
            raise HTTPException(400, "consent_required")
        user = User(
            email=email, google_sub=info["sub"], full_name=info.get("name", ""),
            avatar_url=info.get("picture"), email_verified=True, consent_version=s.terms_version, role=data.role,
        )
        user.is_admin = _is_admin(user)
        db.add(user)
        await db.flush()
    elif not user.is_active:
        raise HTTPException(401, t("account_disabled"))
    else:
        if not user.email_verified:
            # pre-registration by someone who never proved ownership of this email: drop their credentials
            user.password_hash = None
            await _revoke_all(db, user.id)
        user.google_sub = user.google_sub or info["sub"]
        user.email_verified = True
        user.is_admin = user.is_admin or _is_admin(user)
        user.avatar_url = user.avatar_url or info.get("picture")
    return await _issue(db, user, request, response)


@router.post("/refresh", response_model=TokenOut)
async def refresh(request: Request, response: Response, data: RefreshIn | None = None, db: AsyncSession = Depends(get_db)):
    # mobile clients send the token in the body; browsers rely on the httpOnly cookie
    raw = (data.refresh_token if data else "") or request.cookies.get(COOKIE)
    tok = await db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw))) if raw else None
    if not tok:
        raise HTTPException(401, t("session_invalid"))
    if tok.revoked:
        # reuse of a rotated token: revoke every session of this user
        await _revoke_all(db, tok.user_id)
        await db.commit()
        log.warning("refresh_reuse user=%s ip=%s", tok.user_id, client_ip(request))
        raise HTTPException(401, t("session_invalid"))
    user = await db.get(User, tok.user_id)
    exp = tok.expires_at if tok.expires_at.tzinfo else tok.expires_at.replace(tzinfo=timezone.utc)
    if exp < datetime.now(timezone.utc) or not user or not user.is_active:
        raise HTTPException(401, t("session_expired"))
    tok.revoked = True
    return await _issue(db, user, request, response)


@router.post("/logout", status_code=204)
async def logout(request: Request, response: Response, data: RefreshIn | None = None, db: AsyncSession = Depends(get_db)):
    raw = (data.refresh_token if data else "") or request.cookies.get(COOKIE)
    tok = await db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw))) if raw else None
    if tok:
        tok.revoked = True
        await db.commit()
    response.delete_cookie(COOKIE, path="/api/auth")
