import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from ..config import get_settings
from ..i18n import t
from ..ratelimit import rate_limit
from ..security import create_admin_token, decode_admin_token, hash_token

router = APIRouter(prefix="/admin-auth", tags=["admin-auth"])
COOKIE = "admin_session"


class AdminLoginIn(BaseModel):
    login: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=1024)


@router.post("/login", dependencies=[Depends(rate_limit(5))])
async def login(data: AdminLoginIn, response: Response):
    s = get_settings()
    login_ok = secrets.compare_digest(hash_token(data.login), hash_token(s.admin_login))
    password_ok = secrets.compare_digest(hash_token(data.password), hash_token(s.admin_password))
    if not s.admin_login or not s.admin_password or not (login_ok and password_ok):
        raise HTTPException(401, t("invalid_credentials"))
    token = create_admin_token()
    response.set_cookie(COOKIE, token, max_age=s.access_token_minutes * 60, httponly=True,
                        secure=s.cookie_secure, samesite="strict", path="/api/admin-auth")
    return {"access_token": token}


@router.post("/session", dependencies=[Depends(rate_limit(30))])
async def session(request: Request):
    token = request.cookies.get(COOKIE, "")
    if not decode_admin_token(token):
        raise HTTPException(401, t("session_expired"))
    return {"access_token": token}


@router.post("/logout", status_code=204)
async def logout(response: Response):
    response.delete_cookie(COOKIE, path="/api/admin-auth")
