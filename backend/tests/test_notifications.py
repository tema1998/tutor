import os

os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///./test.db")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Job, Notification, User  # noqa: E402
from app.security import create_email_token  # noqa: E402
from app.worker import drain  # noqa: E402


@pytest.fixture
async def client():
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.drop_all)
        await c.run_sync(Base.metadata.create_all)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as ac:
        yield ac


async def login(client, email="u@b.com", admin=False, lang="ru"):
    await client.post("/api/auth/register", json={"email": email, "password": "secret123", "accept_terms": True},
                      headers={"Accept-Language": lang})
    async with SessionLocal() as s:
        u = await s.scalar(select(User).where(User.email == email))
        u.is_admin = admin
        await s.commit()
        uid = u.id
    r = await client.post("/api/auth/verify-email", json={"token": create_email_token(str(uid))})
    from app.security import create_admin_token
    return uid, {"Authorization": "Bearer " + (create_admin_token() if admin else r.json()["access_token"]), "Accept-Language": lang}


async def test_welcome_and_inbox_flow(client):
    _, h = await login(client)
    assert (await client.get("/api/me/inbox")).status_code == 401
    assert (await client.get("/api/me/inbox", headers=h)).json() == {"unread": 1, "changelog": 0}
    r = (await client.get("/api/me/notifications", headers=h)).json()
    assert r["unread"] == 1 and not r["has_more"] and r["items"][0]["title"].startswith("Добро пожаловать")
    nid = r["items"][0]["id"]

    assert (await client.post(f"/api/me/notifications/{nid}/read", headers=h)).status_code == 204
    assert (await client.get("/api/me/inbox", headers=h)).json()["unread"] == 0

    assert (await client.post("/api/me/password", json={"current_password": "secret123", "new_password": "secret456"},
                              headers=h)).status_code == 204
    r = (await client.get("/api/me/notifications?unread=true", headers=h)).json()
    assert [n["kind"] for n in r["items"]] == ["security"]
    assert (await client.post("/api/me/notifications/read-all", headers=h)).status_code == 204
    assert (await client.get("/api/me/inbox", headers=h)).json()["unread"] == 0

    assert (await client.delete("/api/me/notifications", headers=h)).status_code == 204
    assert (await client.get("/api/me/notifications", headers=h)).json()["items"] == []


async def test_notifications_are_private(client):
    _, h1 = await login(client, "a@b.com")
    _, h2 = await login(client, "b@b.com")
    nid = (await client.get("/api/me/notifications", headers=h1)).json()["items"][0]["id"]
    assert (await client.post(f"/api/me/notifications/{nid}/read", headers=h2)).status_code == 404
    assert (await client.delete(f"/api/me/notifications/{nid}", headers=h2)).status_code == 404
    assert (await client.delete(f"/api/me/notifications/{nid}", headers=h1)).status_code == 204


async def test_pagination(client):
    uid, h = await login(client)
    async with SessionLocal() as s:
        s.add_all([Notification(user_id=uid, title=f"n{i}") for i in range(5)])
        await s.commit()
    page = (await client.get("/api/me/notifications?limit=4", headers=h)).json()
    assert len(page["items"]) == 4 and page["has_more"]
    rest = (await client.get("/api/me/notifications", params={"limit": 4, "before": page["items"][-1]["created_at"]},
                             headers=h)).json()
    assert len(rest["items"]) >= 1 and not rest["has_more"]


async def test_preferences(client):
    _, h = await login(client)
    url = "/api/me/notification-settings"
    assert (await client.get(url, headers=h)).json() == {"product_inapp": True, "product_email": False}
    r = await client.patch(url, json={"product_email": True}, headers=h)
    assert r.json() == {"product_inapp": True, "product_email": True}
    assert (await client.get(url, headers=h)).json()["product_email"] is True


async def test_changelog_publish_and_broadcast(client):
    _, admin = await login(client, "admin@b.com", admin=True)
    _, ru = await login(client, "ru@b.com")
    _, en = await login(client, "en@b.com")
    _, quiet = await login(client, "quiet@b.com")
    await client.patch("/api/me/notification-settings", json={"product_inapp": False, "product_email": True}, headers=quiet)

    entry = {"tag": "new", "title_ru": "  Палитра команд ", "body_ru": "Ctrl+K", "notify": True}
    assert (await client.post("/api/admin/changelog", json=entry, headers=ru)).status_code == 403
    assert (await client.post("/api/admin/changelog", json={**entry, "title_ru": "  "}, headers=admin)).status_code == 422
    r = await client.post("/api/admin/changelog", json=entry, headers=admin)
    assert r.status_code == 201 and r.json()["title_ru"] == "Палитра команд"
    eid = r.json()["id"]
    listed = await client.get("/api/admin/changelog", headers=admin)
    assert listed.status_code == 200 and listed.json()["total"] == 1
    assert listed.json()["items"][0]["id"] == eid

    assert (await client.get("/api/me/inbox", headers=ru)).json()["changelog"] == 1
    items = (await client.get("/api/changelog", headers=en)).json()["items"]
    assert items[0]["title"] == "Палитра команд" and items[0]["body"] == "Ctrl+K" and items[0]["unread"]

    await drain()
    titles = lambda h: client.get("/api/me/notifications?unread=true", headers=h)  # noqa: E731
    assert (await titles(ru)).json()["items"][0]["title"] == "Палитра команд"
    assert (await titles(en)).json()["items"][0]["title"] == "Палитра команд"
    assert [n["kind"] for n in (await titles(quiet)).json()["items"]] == ["system"]  # only the welcome one
    async with SessionLocal() as s:
        emails = (await s.scalars(select(Job).where(Job.task == "email.changelog"))).all()
        assert len(emails) == 1 and emails[0].status == "done"
        # re-running the broadcast doesn't duplicate anything
        from app.tasks.notifications import changelog_broadcast
        await changelog_broadcast(entry_id=eid)
        assert len((await s.scalars(select(Notification).where(Notification.ref == f"changelog:{eid}"))).all()) == 3

    assert (await client.post("/api/changelog/seen", headers=ru)).status_code == 204
    assert (await client.get("/api/me/inbox", headers=ru)).json()["changelog"] == 0
    assert not (await client.get("/api/changelog", headers=ru)).json()["items"][0]["unread"]

    r = await client.patch(f"/api/admin/changelog/{eid}", json={"tag": "improved", "title_ru": "Палитра"}, headers=admin)
    assert r.json()["tag"] == "improved" and (await client.get(f"/api/admin/changelog/{eid}", headers=admin)).json()["title_ru"] == "Палитра"
    assert (await client.delete(f"/api/admin/changelog/{eid}", headers=admin)).status_code == 204
    assert (await client.get("/api/changelog", headers=ru)).json() == {"items": [], "total": 0}
    assert (await client.get("/api/me/notifications", headers=ru)).json()["items"][0]["kind"] == "system"
    assert (await client.delete(f"/api/admin/changelog/{eid}", headers=admin)).status_code == 404
