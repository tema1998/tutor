from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from sqlalchemy import text

from .config import get_settings
from .db import engine
from .i18n import t
from .routers import (
    admin, admin_auth, admin_backups, admin_content, auth, billing, exams, family, learning, mistakes, notifications, users,
)

s = get_settings()
app = FastAPI(
    title=s.app_name, docs_url=None if s.is_prod else "/api/docs",
    redoc_url=None, openapi_url=None if s.is_prod else "/api/openapi.json",
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    try:
        path = request.url.path
        big = path in ("/api/me/avatar", "/api/admin/content/tasks/upload-image", "/api/admin/content/tasks/parse-file")
        limit = (s.max_parse_file_bytes if path.endswith("parse-file") else
                 5 * 1024 * 1024 if "/tasks/" in path else s.max_avatar_bytes) + 1024 if big else s.max_body_bytes
        too_big = int(request.headers.get("content-length", 0)) > limit
    except ValueError:
        too_big = True
    if too_big:
        return JSONResponse({"detail": t("request_too_large")}, status_code=413)
    resp = await call_next(request)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    resp.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    resp.headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups"
    if s.is_prod:
        resp.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if request.url.path.startswith("/api/"):
        resp.headers.setdefault("Cache-Control", "no-store")
    return resp


# dev only: lets the mobile web preview / LAN clients reach the API from another origin
if not s.is_prod:
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

if s.trusted_hosts:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[h.strip() for h in s.trusted_hosts.split(",") if h.strip()])


app.include_router(admin_auth.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(users.router, prefix="/api")
app.include_router(users.public, prefix="/api")
app.include_router(notifications.router, prefix="/api")
app.include_router(notifications.admin, prefix="/api")
app.include_router(admin.router, prefix="/api")
app.include_router(admin_backups.router, prefix="/api")
app.include_router(billing.router, prefix="/api")
app.include_router(billing.hooks, prefix="/api")
app.include_router(family.router, prefix="/api")
app.include_router(learning.router, prefix="/api")
app.include_router(mistakes.router, prefix="/api")
app.include_router(exams.router, prefix="/api")
app.include_router(admin_content.router, prefix="/api")
app.include_router(admin_content.public, prefix="/api")


@app.get("/api/health", tags=["meta"])
async def health():
    async with engine.connect() as c:
        await c.execute(text("select 1"))
    return {"status": "ok"}


@app.get("/api/config", tags=["meta"])
async def public_config():
    return {
        "app_name": s.app_name, "google_client_id": s.google_client_id, "terms_version": s.terms_version,
    }
