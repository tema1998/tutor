import os

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///./test.db"
os.environ["RATE_LIMIT_ENABLED"] = "false"
os.environ["COOKIE_SECURE"] = "false"

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.db import Base, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture
async def client():
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.drop_all)
        await c.run_sync(Base.metadata.create_all)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as ac:
        yield ac


REG = {"email": "A@b.com", "password": "secret123", "accept_terms": True}


async def test_register_requires_consent(client):
    r = await client.post("/api/auth/register", json={**REG, "accept_terms": False})
    assert r.status_code == 400


async def test_full_flow(client):
    r = await client.post("/api/auth/register", json=REG)
    assert r.status_code == 201
    assert (await client.post("/api/auth/login", json={"email": "a@b.com", "password": "secret123"})).status_code == 403
    from app.security import create_email_token
    from app.db import SessionLocal
    from app.models import User
    from sqlalchemy import select
    async with SessionLocal() as s:
        uid = str((await s.scalar(select(User))).id)
    r = await client.post("/api/auth/verify-email", json={"token": create_email_token(uid)})
    assert r.status_code == 200
    h = {"Authorization": "Bearer " + r.json()["access_token"]}
    assert (await client.get("/api/me", headers=h)).json()["email"] == "a@b.com"
    assert (await client.post("/api/auth/register", json=REG)).status_code == 409
    assert (await client.post("/api/auth/login", json={"email": "a@b.com", "password": "bad"})).status_code == 401

    r2 = await client.post("/api/auth/refresh")
    assert r2.status_code == 200
    assert (await client.get("/api/me/export", headers=h)).status_code == 200

    assert (await client.request("DELETE", "/api/me", headers=h, json={"password": "secret123"})).status_code == 204
    assert (await client.get("/api/me", headers=h)).status_code == 401


async def test_register_with_email_verification_disabled(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "email_verification", False)
    r = await client.post("/api/auth/register", json=REG)
    assert r.status_code == 201
    assert r.json()["access_token"]
    h = {"Authorization": "Bearer " + r.json()["access_token"]}
    assert (await client.get("/api/me", headers=h)).json()["email_verified"] is True


async def test_unauthorized(client):
    assert (await client.get("/api/me")).status_code == 401


async def _verified_user(client):
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import User
    from app.security import create_email_token

    await client.post("/api/auth/register", json=REG)
    async with SessionLocal() as s:
        uid = str((await s.scalar(select(User))).id)
    tok = create_email_token(uid)
    assert (await client.post("/api/auth/verify-email", json={"token": tok})).status_code == 200
    return uid, tok


async def test_russian_errors_and_roles(client):
    bad = {"email": "x@b.com", "password": "nope-pass1"}
    assert (await client.post("/api/auth/login", json=bad)).json()["detail"] == "Неверный email или пароль"
    r = await client.post("/api/auth/login", json=bad, headers={"Accept-Language": "en-GB,en;q=0.8"})
    assert r.json()["detail"] == "Неверный email или пароль"
    r = await client.post("/api/auth/register", json={**REG, "password": "abcdefghij"})
    assert "буквы и цифры" in r.json()["detail"][0]["msg"]

    r = await client.post("/api/auth/register", json={**REG, "role": "parent"})
    from sqlalchemy import select
    from app.db import SessionLocal
    from app.models import User
    from app.security import create_email_token
    async with SessionLocal() as s:
        uid = str((await s.scalar(select(User))).id)
    r = await client.post("/api/auth/verify-email", json={"token": create_email_token(uid)})
    assert r.json()["user"]["role"] == "parent"
    h = {"Authorization": "Bearer " + r.json()["access_token"]}
    r = await client.patch("/api/me", json={"role": "student"}, headers=h)
    assert r.json()["role"] == "student" and r.json()["full_name"] == ""
    assert (await client.patch("/api/me", json={"role": "teacher"}, headers=h)).status_code == 422


async def test_refresh_token_in_body(client):
    """Mobile clients store the token themselves instead of the cookie."""
    await _verified_user(client)
    r = await client.post("/api/auth/login", json={"email": "a@b.com", "password": "secret123"})
    assert r.status_code == 200
    raw = r.json()["refresh_token"]
    assert raw
    client.cookies.clear()  # pretend there is no cookie
    r = await client.post("/api/auth/refresh", json={"refresh_token": raw})
    assert r.status_code == 200
    assert r.json()["access_token"] and r.json()["refresh_token"]
    # the rotated token is single-use
    assert (await client.post("/api/auth/refresh", json={"refresh_token": raw})).status_code == 401
    assert (await client.post("/api/auth/refresh", json={"refresh_token": "nope"})).status_code == 401


async def test_verify_token_single_use(client):
    _, tok = await _verified_user(client)
    assert (await client.post("/api/auth/verify-email", json={"token": tok})).status_code == 400


async def test_lockout(client):
    await _verified_user(client)
    bad = {"email": "a@b.com", "password": "wrong-pass1"}
    for _ in range(5):
        assert (await client.post("/api/auth/login", json=bad)).status_code == 401
    good = {"email": "a@b.com", "password": "secret123"}
    assert (await client.post("/api/auth/login", json=good)).status_code == 429


async def test_password_reset(client):
    from app.db import SessionLocal
    from app.models import User
    from app.security import create_reset_token
    from sqlalchemy import select

    uid, _ = await _verified_user(client)
    async with SessionLocal() as s:
        old_hash = (await s.scalar(select(User))).password_hash
    tok = create_reset_token(uid, old_hash)
    new = {"token": tok, "new_password": "brandnew456"}
    assert (await client.post("/api/auth/reset-password", json={**new, "new_password": "short"})).status_code == 422
    assert (await client.post("/api/auth/reset-password", json=new)).status_code == 204
    assert (await client.post("/api/auth/reset-password", json=new)).status_code == 400
    assert (await client.post("/api/auth/refresh")).status_code == 401
    r = await client.post("/api/auth/login", json={"email": "a@b.com", "password": "brandnew456"})
    assert r.status_code == 200


async def test_forgot_password_no_enumeration(client):
    r = await client.post("/api/auth/forgot-password", json={"email": "nobody@b.com"})
    assert r.status_code == 200


async def test_security_headers_and_body_limit(client):
    r = await client.get("/api/health")
    assert r.headers["x-frame-options"] == "DENY" and "permissions-policy" in r.headers
    r = await client.post("/api/auth/login", content=b"x" * 70000, headers={"content-type": "application/json"})
    assert r.status_code == 413


async def _login(client, email, admin=False):
    from sqlalchemy import select
    from app.db import SessionLocal
    from app.models import User
    from app.security import create_email_token
    await client.post("/api/auth/register", json={**REG, "email": email})
    async with SessionLocal() as s:
        u = await s.scalar(select(User).where(User.email == email))
        u.is_admin = admin
        await s.commit()
        uid = str(u.id)
    r = await client.post("/api/auth/verify-email", json={"token": create_email_token(uid)})
    from app.security import create_admin_token
    return uid, {"Authorization": "Bearer " + (create_admin_token() if admin else r.json()["access_token"])}


async def test_admin_access_and_actions(client):
    _, user_h = await _login(client, "u@b.com")
    admin_id, admin_h = await _login(client, "admin@b.com", admin=True)
    assert (await client.get("/api/admin/stats")).status_code == 403
    assert (await client.get("/api/admin/stats", headers=user_h)).status_code == 403

    st = (await client.get("/api/admin/stats", headers=admin_h)).json()
    assert st["total"] == 2 and st["admins"] == 1 and len(st["signups"]) == 14

    lst = (await client.get("/api/admin/users?q=u@b", headers=admin_h)).json()
    assert lst["total"] == 1
    uid = lst["items"][0]["id"]

    assert (await client.patch(f"/api/admin/users/{admin_id}", json={"is_admin": True}, headers=admin_h)).status_code == 400
    r = await client.patch(f"/api/admin/users/{uid}", json={"is_active": False}, headers=admin_h)
    assert r.status_code == 200 and r.json()["is_active"] is False
    assert (await client.get("/api/me", headers=user_h)).status_code == 401

    assert (await client.delete(f"/api/admin/users/{uid}", headers=admin_h)).status_code == 204
    assert (await client.get("/api/admin/users", headers=admin_h)).json()["total"] == 1


async def test_separate_admin_session(client, monkeypatch):
    from app.security import create_access_token, create_admin_token, decode_admin_token

    uid, _ = await _login(client, "legacy@b.com", admin=True)
    ordinary = {"Authorization": "Bearer " + create_access_token(uid)}
    assert (await client.get("/api/admin/stats", headers=ordinary)).status_code == 403
    assert (await client.post("/api/admin-auth/login", json={"login": "test-admin", "password": "bad"})).status_code == 401
    r = await client.post("/api/admin-auth/login", json={"login": "test-admin", "password": "test-admin-password-123"})
    assert r.status_code == 200
    token = r.json()["access_token"]
    h = {"Authorization": "Bearer " + token}
    assert (await client.get("/api/admin/stats", headers=h)).status_code == 200
    assert (await client.get("/api/me", headers=h)).status_code == 401
    assert (await client.post("/api/admin-auth/session")).json()["access_token"] == token
    assert (await client.post("/api/admin-auth/logout")).status_code == 204
    assert (await client.post("/api/admin-auth/session")).status_code == 401
    monkeypatch.setattr(get_settings(), "admin_password", "changed-password-123")
    assert not decode_admin_token(token)
    assert decode_admin_token(create_admin_token())
    monkeypatch.setattr(get_settings(), "admin_password", "")
    assert not decode_admin_token(token)
    assert (await client.post("/api/admin-auth/login", json={"login": "test-admin", "password": "test-admin-password-123"})).status_code == 401


async def test_feedback_flow(client):
    _, user_h = await _login(client, "u@b.com")
    _, admin_h = await _login(client, "admin@b.com", admin=True)
    assert (await client.post("/api/me/feedback", json={"message": "hello there"})).status_code == 401
    assert (await client.post("/api/me/feedback", json={"message": "x"}, headers=user_h)).status_code == 422
    r = await client.post("/api/me/feedback", json={"category": "bug", "message": "Сломалось", "page": "/app"}, headers=user_h)
    assert r.status_code == 201
    assert (await client.get("/api/admin/feedback", headers=user_h)).status_code == 403
    lst = (await client.get("/api/admin/feedback?status=new", headers=admin_h)).json()
    assert lst["total"] == 1 and lst["new"] == 1 and lst["items"][0]["email"] == "u@b.com"
    fid = lst["items"][0]["id"]
    r = await client.patch(f"/api/admin/feedback/{fid}", json={"status": "done", "note": "ok"}, headers=admin_h)
    assert r.json()["status"] == "done" and r.json()["note"] == "ok"
    assert (await client.get("/api/admin/feedback?status=new", headers=admin_h)).json()["total"] == 0
    assert (await client.delete(f"/api/admin/feedback/{fid}", headers=admin_h)).status_code == 204
    await client.post("/api/me/feedback", json={"message": "again!!"}, headers=user_h)
    assert (await client.request("DELETE", "/api/me", json={"password": "secret123"}, headers=user_h)).status_code == 204
    assert (await client.get("/api/admin/feedback", headers=admin_h)).json()["total"] == 0


async def test_email_change(client):
    from sqlalchemy import select
    from app.db import SessionLocal
    from app.models import Job
    from app.security import create_email_change_token

    uid, h = await _login(client, "u@b.com")
    await _login(client, "taken@b.com")
    await client.post("/api/auth/register", json={**REG, "email": "stub@b.com"})
    url = "/api/me/email"
    assert (await client.post(url, json={"new_email": "n@b.com", "password": "bad"}, headers=h)).status_code == 400
    assert (await client.post(url, json={"new_email": "U@b.com", "password": "secret123"}, headers=h)).status_code == 400
    assert (await client.post(url, json={"new_email": "taken@b.com", "password": "secret123"}, headers=h)).status_code == 409
    assert (await client.post(url, json={"new_email": "Stub@b.com", "password": "secret123"}, headers=h)).status_code == 200
    async with SessionLocal() as s:
        job = await s.scalar(select(Job).where(Job.task == "email.email_change"))
    assert job.payload == {"user_id": uid, "new_email": "stub@b.com"}

    confirm = "/api/auth/confirm-email-change"
    tok = create_email_change_token(uid, "u@b.com", "stub@b.com")
    assert (await client.post(confirm, json={"token": "garbage"})).status_code == 400
    assert (await client.post(confirm, json={"token": create_email_change_token(uid, "other@b.com", "x@b.com")})).status_code == 400
    r = await client.post(confirm, json={"token": tok})
    assert r.status_code == 200 and r.json()["user"]["email"] == "stub@b.com"
    assert (await client.post(confirm, json={"token": tok})).status_code == 400
    assert (await client.get("/api/me", headers={"Authorization": "Bearer " + r.json()["access_token"]})).status_code == 200
    async with SessionLocal() as s:
        notice = await s.scalar(select(Job).where(Job.task == "email.email_changed"))
    assert notice.payload == {"old_email": "u@b.com", "new_email": "stub@b.com", "lang": "ru"}
    assert (await client.post("/api/auth/login", json={"email": "u@b.com", "password": "secret123"})).status_code == 401
    assert (await client.post("/api/auth/login", json={"email": "stub@b.com", "password": "secret123"})).status_code == 200

    taken = create_email_change_token(uid, "stub@b.com", "taken@b.com")
    assert (await client.post(confirm, json={"token": taken})).status_code == 409


async def test_avatar_upload(client, monkeypatch):
    from app import storage
    store: dict[str, tuple[bytes, str]] = {}

    async def put(key, data, ctype): store[key] = (data, ctype)
    async def delete(key): store.pop(key, None)
    async def presigned_url(key, expires=300): return "https://b2.example/" + key
    monkeypatch.setattr(storage, "enabled", lambda: True)
    monkeypatch.setattr(storage, "put", put)
    monkeypatch.setattr(storage, "delete", delete)
    monkeypatch.setattr(storage, "presigned_url", presigned_url)

    uid, h = await _login(client, "u@b.com")
    jpeg = b"\xff\xd8\xff\xe0" + b"0" * 100
    assert (await client.put("/api/me/avatar", content=b"GIF89a....", headers=h)).status_code == 400
    assert (await client.put("/api/me/avatar", content=jpeg + b"0" * 300000, headers=h)).status_code == 413
    r = await client.put("/api/me/avatar", content=jpeg, headers=h)
    assert r.status_code == 200 and r.json()["avatar_url"].startswith(f"/api/avatars/{uid}")
    assert store[f"avatars/{uid}"][1] == "image/jpeg"
    r = await client.get(f"/api/avatars/{uid}")
    assert r.status_code == 302 and r.headers["location"] == f"https://b2.example/avatars/{uid}"
    assert (await client.delete("/api/me/avatar", headers=h)).json()["avatar_url"] is None
    assert not store
    assert (await client.get(f"/api/avatars/{uid}")).status_code == 404


async def test_avatar_storage_disabled(client):
    _, h = await _login(client, "u@b.com")
    assert (await client.put("/api/me/avatar", content=b"\xff\xd8\xff", headers=h)).status_code == 503


def _google(monkeypatch, client_id="web-client-id", **claims):
    """Enable Google sign-in and make the ID-token check return `claims` (only for the configured audience)."""
    from app.config import get_settings
    from app.routers import auth

    monkeypatch.setattr(get_settings(), "google_client_id", client_id)
    info = {"sub": "g-123", "email": "G@Mail.com", "email_verified": True, "name": "Гугл Юзер", "picture": "https://p/x.png", **claims}

    def verify(token, request, audience):
        if token != "good" or audience != client_id:
            raise ValueError("bad token")
        return info

    monkeypatch.setattr(auth.id_token, "verify_oauth2_token", verify)


async def test_google_disabled_without_client_id(client, monkeypatch):
    _google(monkeypatch, client_id="")
    assert (await client.post("/api/auth/google", json={"credential": "good"})).status_code == 503


async def test_google_sign_up_and_sign_in(client, monkeypatch):
    _google(monkeypatch)
    assert (await client.post("/api/auth/google", json={"credential": "bad", "accept_terms": True})).status_code == 401
    r = await client.post("/api/auth/google", json={"credential": "good"})
    assert r.status_code == 400 and r.json()["detail"] == "consent_required"

    r = await client.post("/api/auth/google", json={"credential": "good", "accept_terms": True, "role": "parent"})
    assert r.status_code == 200
    body = r.json()
    assert body["refresh_token"]  # the mobile app keeps it in secure storage
    u = body["user"]
    assert u["email"] == "g@mail.com" and u["role"] == "parent" and u["has_google"] and not u["has_password"]
    assert u["email_verified"] and u["full_name"] == "Гугл Юзер"

    # returning user: no consent needed, same account
    r = await client.post("/api/auth/google", json={"credential": "good"})
    assert r.status_code == 200 and r.json()["user"]["id"] == u["id"]


async def test_google_links_existing_password_account(client, monkeypatch):
    await _verified_user(client)
    _google(monkeypatch, email="a@b.com")
    r = await client.post("/api/auth/google", json={"credential": "good"})
    assert r.status_code == 200
    u = r.json()["user"]
    assert u["has_google"] and u["has_password"]
    assert (await client.post("/api/auth/login", json={"email": "a@b.com", "password": "secret123"})).status_code == 200


async def test_google_unverified_email_rejected(client, monkeypatch):
    _google(monkeypatch, email_verified=False)
    assert (await client.post("/api/auth/google", json={"credential": "good", "accept_terms": True})).status_code == 401


async def test_dev_auth_env_does_not_bypass_login(client, monkeypatch):
    await _verified_user(client)
    monkeypatch.setenv("DEV_AUTH_EMAIL", "a@b.com")
    get_settings.cache_clear()
    try:
        assert (await client.get("/api/me")).status_code == 401
        assert (await client.get("/api/me", headers={"Authorization": "Bearer invalid"})).status_code == 401
    finally:
        get_settings.cache_clear()
