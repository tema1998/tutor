from test_learning import client, login  # noqa: F401  (sets the test DB env before the app is imported)


async def test_quote_admin_crud_and_public_list(client):  # noqa: F811
    _, admin = await login(client, "admin@b.com", admin=True)
    _, student = await login(client)

    assert (await client.get("/api/admin/content/quotes", headers=student)).status_code == 403
    assert (await client.get("/api/quotes")).json() == []

    r = await client.post("/api/admin/content/quotes", json={"text": "Ученье — свет", "author": "Народ"}, headers=admin)
    assert r.status_code == 201, r.text
    q = r.json()
    assert q["is_active"] is True
    assert (await client.get("/api/quotes")).json() == [{"text": "Ученье — свет", "author": "Народ"}]

    assert (await client.post("/api/admin/content/quotes", json={"text": "", "author": "x"}, headers=admin)).status_code == 422

    edited = await client.patch(f"/api/admin/content/quotes/{q['id']}", json={"text": "Ученье свет", "is_active": False}, headers=admin)
    assert edited.status_code == 200 and edited.json()["text"] == "Ученье свет" and edited.json()["is_active"] is False
    assert (await client.get("/api/quotes")).json() == []
    assert len((await client.get("/api/admin/content/quotes", headers=admin)).json()) == 1

    assert (await client.delete(f"/api/admin/content/quotes/{q['id']}", headers=admin)).status_code == 204
    assert (await client.patch(f"/api/admin/content/quotes/{q['id']}", json={"text": "x"}, headers=admin)).status_code == 404
