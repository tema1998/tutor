import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError

from .config import get_settings

_ph = PasswordHasher()


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, hashed: str | None) -> bool:
    if not hashed:
        return False
    try:
        return _ph.verify(hashed, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def create_access_token(user_id: str) -> str:
    s = get_settings()
    exp = datetime.now(timezone.utc) + timedelta(minutes=s.access_token_minutes)
    return jwt.encode({"sub": user_id, "exp": exp, "typ": "access"}, s.secret_key, algorithm="HS256")


def decode_access_token(token: str) -> str | None:
    try:
        data = jwt.decode(token, get_settings().secret_key, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    return data["sub"] if data.get("typ") == "access" else None


def _admin_fingerprint() -> str:
    s = get_settings()
    return hmac.new(s.secret_key.encode(), f"{s.admin_login}\0{s.admin_password}".encode(), hashlib.sha256).hexdigest()


def create_admin_token() -> str:
    s = get_settings()
    exp = datetime.now(timezone.utc) + timedelta(minutes=s.access_token_minutes)
    return jwt.encode({"sub": "admin", "typ": "admin", "exp": exp, "fp": _admin_fingerprint()}, s.secret_key, algorithm="HS256")


def decode_admin_token(token: str) -> bool:
    s = get_settings()
    if not s.admin_login or not s.admin_password:
        return False
    try:
        data = jwt.decode(token, s.secret_key, algorithms=["HS256"], options={"require": ["exp", "sub"]})
    except jwt.PyJWTError:
        return False
    return data.get("typ") == "admin" and data.get("sub") == "admin" and secrets.compare_digest(str(data.get("fp", "")), _admin_fingerprint())


def create_email_token(user_id: str) -> str:
    s = get_settings()
    exp = datetime.now(timezone.utc) + timedelta(hours=s.email_token_hours)
    return jwt.encode({"sub": user_id, "exp": exp, "typ": "verify"}, s.secret_key, algorithm="HS256")


def decode_email_token(token: str) -> str | None:
    try:
        data = jwt.decode(token, get_settings().secret_key, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    return data["sub"] if data.get("typ") == "verify" else None


def create_email_change_token(user_id: str, current_email: str, new_email: str) -> str:
    s = get_settings()
    exp = datetime.now(timezone.utc) + timedelta(hours=s.email_token_hours)
    return jwt.encode(
        {"sub": user_id, "exp": exp, "typ": "email_change", "new": new_email, "fp": _fingerprint(current_email)},
        s.secret_key, algorithm="HS256",
    )


def decode_email_change_token(token: str) -> tuple[str, str, str] | None:
    """Returns (user_id, new email, current-email fingerprint). Single-use: fingerprint changes once the email does."""
    try:
        data = jwt.decode(token, get_settings().secret_key, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    ok = data.get("typ") == "email_change" and "new" in data and "fp" in data
    return (data["sub"], data["new"], data["fp"]) if ok else None


def email_fingerprint_ok(email: str, fp: str) -> bool:
    return secrets.compare_digest(_fingerprint(email), fp)


def new_refresh_token() -> tuple[str, str]:
    raw = secrets.token_urlsafe(48)
    return raw, hash_token(raw)


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def _fingerprint(password_hash: str | None) -> str:
    return hash_token(password_hash or "")[:16]


def create_reset_token(user_id: str, password_hash: str | None) -> str:
    s = get_settings()
    exp = datetime.now(timezone.utc) + timedelta(minutes=s.reset_token_minutes)
    return jwt.encode(
        {"sub": user_id, "exp": exp, "typ": "reset", "fp": _fingerprint(password_hash)}, s.secret_key, algorithm="HS256"
    )


def decode_reset_token(token: str) -> tuple[str, str] | None:
    """Returns (user_id, password fingerprint). Token is single-use: fingerprint changes once the password does."""
    try:
        data = jwt.decode(token, get_settings().secret_key, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    return (data["sub"], data["fp"]) if data.get("typ") == "reset" and "fp" in data else None


def reset_fingerprint_ok(password_hash: str | None, fp: str) -> bool:
    return secrets.compare_digest(_fingerprint(password_hash), fp)


FAMILY_INVITE_DAYS = 7


def create_family_token(student_id: str) -> tuple[str, datetime]:
    """Invite link a student sends to a parent so the parent can link the account (and pay for it)."""
    exp = datetime.now(timezone.utc) + timedelta(days=FAMILY_INVITE_DAYS)
    return jwt.encode({"sub": student_id, "exp": exp, "typ": "family"}, get_settings().secret_key, algorithm="HS256"), exp


def decode_family_token(token: str) -> str | None:
    try:
        data = jwt.decode(token, get_settings().secret_key, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    return data["sub"] if data.get("typ") == "family" else None
