import json
from datetime import timedelta

from sqlalchemy import select, update
from test_learning import client, login  # noqa: F401  (sets the test DB env before the app is imported)

from app import ai_tasks
from app.config import get_settings
from app.db import SessionLocal
from app.models import AiRequest, Mistake, now

BASE = {"part": "A", "kind": "single", "options": ["1 м/с", "2 м/с", "3 м/с"], "answer": ["1"], "is_published": True,
        "option_notes": ["не перевёл км/ч в м/с", "верно", "сложил вместо вычитания"]}


async def setup(client, admin):
    await client.post("/api/admin/content/subjects", json={"id": "physics", "name": "Физика"}, headers=admin)
    topic = (await client.post("/api/admin/content/topics", json={"subject_id": "physics", "title": "Кинематика"}, headers=admin)).json()
    other = (await client.post("/api/admin/content/topics", json={"subject_id": "physics", "title": "Оптика"}, headers=admin)).json()

    async def task(text, skills, topic_id=topic["id"]):
        r = await client.post("/api/admin/content/tasks", json={**BASE, "subject_id": "physics", "topic_id": topic_id,
                                                                "text": text, "skills": skills}, headers=admin)
        assert r.status_code == 201, r.text
        return r.json()

    proto = await task("Прототип", ["относительная скорость", "перевод км/ч в м/с"])
    analog = await task("Аналог", ["Относительная скорость"])
    unrelated = await task("Чужое", ["закон преломления"], other["id"])
    return proto, analog, unrelated


async def due_now(mid=None):
    async with SessionLocal() as s:
        q = update(Mistake).values(next_review_at=now() - timedelta(seconds=1))
        await s.execute(q.where(Mistake.id == mid) if mid else q)
        await s.commit()


async def test_mistake_lifecycle_and_trainer_order(client):  # noqa: F811
    _, admin = await login(client, "admin@b.com", admin=True)
    _, h = await login(client)
    proto, analog, unrelated = await setup(client, admin)

    # wrong answer → mistake with the error type of the chosen option
    r = (await client.post("/api/trainer/answer", json={"task_id": proto["id"], "answer": ["0"]}, headers=h)).json()
    assert r["correct"] is False and r["mistake"] == "added"
    lst = (await client.get("/api/mistakes?subject=physics", headers=h)).json()
    assert lst["summary"] == {"open": 1, "due": 1, "resolved": 0}
    item = lst["items"][0]
    assert item["error_note"] == "не перевёл км/ч в м/с" and item["need"] == 3 and item["task"]["id"] == proto["id"]
    assert {"skill": "относительная скорость", "open": 1} in lst["skills"]

    # trainer: a due review comes first, served as an analog (shared skill within the topic), never the unrelated task
    nxt = (await client.get("/api/trainer/next?subject=physics", headers=h)).json()
    assert nxt["reason"] == "review" and nxt["task"]["id"] == analog["id"] and nxt["note"] == "не перевёл км/ч в м/с"
    # review session gives the same analog
    rv = (await client.get("/api/mistakes/next?subject=physics", headers=h)).json()
    assert rv["kind"] == "analog" and rv["task"]["id"] == analog["id"] and rv["mistake"]["id"] == item["id"]

    # correct on the analog → progress (1/3), next review in a day; a second correct the same day doesn't count
    r = (await client.post("/api/trainer/answer", json={"task_id": analog["id"], "answer": ["1"], "mode": "review"}, headers=h)).json()
    assert r["correct"] and r["mistake"] == "progress"
    r = (await client.post("/api/trainer/answer", json={"task_id": proto["id"], "answer": ["1"]}, headers=h)).json()
    assert r["mistake"] is None
    async with SessionLocal() as s:
        m = await s.scalar(select(Mistake))
        assert m.correct_streak == 1 and m.next_review_at.replace(tzinfo=None) > (now() + timedelta(hours=23)).replace(tzinfo=None)
    assert (await client.get("/api/mistakes/summary?subject=physics", headers=h)).json()["due"] == 0

    # two more spaced correct answers resolve it
    for expected in ("progress", "resolved"):
        await due_now()
        r = (await client.post("/api/trainer/answer", json={"task_id": proto["id"], "answer": ["1"]}, headers=h)).json()
        assert r["mistake"] == expected
    lst = (await client.get("/api/mistakes?subject=physics&status=resolved", headers=h)).json()
    assert lst["summary"]["resolved"] == 1 and lst["items"][0]["status"] == "resolved"
    assert (await client.get("/api/mistakes/next?subject=physics", headers=h)).json()["task"] is None

    # exam answers feed mistakes too: a wrong answer on a fresh task in the trainer, then no analog → original later
    r = (await client.post("/api/trainer/answer", json={"task_id": unrelated["id"], "answer": ["2"]}, headers=h)).json()
    assert r["mistake"] == "added"
    rv = (await client.get("/api/mistakes/next?subject=physics", headers=h)).json()
    assert rv["task"] is None and rv["can_generate"] is False  # just seen, no analog, AI off


async def test_weak_skills_first(client):  # noqa: F811
    _, admin = await login(client, "admin@b.com", admin=True)
    _, h = await login(client)
    proto, analog, unrelated = await setup(client, admin)
    extra = (await client.post("/api/admin/content/tasks", json={**BASE, "subject_id": "physics", "text": "Ещё",
                                                                 "skills": ["закон преломления"]}, headers=admin)).json()
    # two wrong answers on «закон преломления», resolved mistakes don't matter here — mark them not due
    for _ in range(2):
        await client.post("/api/trainer/answer", json={"task_id": unrelated["id"], "answer": ["0"]}, headers=h)
    async with SessionLocal() as s:
        await s.execute(update(Mistake).values(next_review_at=now() + timedelta(days=5)))
        await s.commit()
    nxt = (await client.get(f"/api/trainer/next?subject=physics&exclude={unrelated['id']}", headers=h)).json()
    assert nxt["reason"] == "weak" and nxt["task"]["id"] == extra["id"]


async def test_reports(client):  # noqa: F811
    _, admin = await login(client, "admin@b.com", admin=True)
    _, h = await login(client)
    proto, *_ = await setup(client, admin)
    url = f"/api/tasks/{proto['id']}/report"
    assert (await client.post(url, json={"reason": "answer", "message": "ответ 3"}, headers=h)).status_code == 204
    assert (await client.post(url, json={"reason": "condition", "message": "опечатка"}, headers=h)).status_code == 204
    assert (await client.post(url, json={"reason": "bad"}, headers=h)).status_code == 422
    reps = (await client.get("/api/admin/content/reports", headers=admin)).json()
    assert len(reps) == 1 and reps[0]["reason"] == "condition" and reps[0]["message"] == "опечатка"
    got = (await client.get("/api/admin/content/tasks?subject_id=physics&reported=true", headers=admin)).json()
    assert got["total"] == 1 and got["items"][0]["reports"] == 1
    r = await client.patch(f"/api/admin/content/reports/{reps[0]['id']}", json={"status": "fixed"}, headers=admin)
    assert r.json()["status"] == "fixed"
    assert (await client.get("/api/admin/content/reports", headers=admin)).json() == []
    assert (await client.get("/api/admin/content/reports", headers=h)).status_code in (401, 403)


def chat_script(outputs):
    async def chat(messages, **kw):
        from app.ai import _usage
        if (u := _usage.get()) is not None:
            u.add(kw.get("model") or get_settings().groq_model, {"prompt_tokens": 1000, "completion_tokens": 500})
        out = outputs["solve"] if kw.get("tools") or not kw.get("schema") else outputs["classify"] if "option_notes" in kw["schema"]["properties"] and "mode" not in kw["schema"]["properties"] else outputs["generate"]
        return {"content": out if isinstance(out, str) else json.dumps(out, ensure_ascii=False)}
    return chat


GEN = {
    "mode": "conceptual", "kind": "single", "text": "Новое задание про катер и течение реки.",
    "options": ["1 м/с", "2 м/с", "4 м/с"], "option_notes": ["не учёл течение", "верно", "сложил скорости"], "answer": ["2"],
    "params": [], "answer_expr": "", "solution": "Решение.", "changes": "Новый сюжет.",
    "image": {"strategy": "none", "plot": {"x_label": "", "y_label": "", "series": [], "marks": []}, "note": ""},
    "topic": "Относительность движения", "skills": ["относительная скорость", "скорость течения"], "difficulty": 2,
}


async def test_admin_classify_analogs_and_usage(client, monkeypatch):  # noqa: F811
    _, admin = await login(client, "admin@b.com", admin=True)
    proto, *_ = await setup(client, admin)
    monkeypatch.setattr(get_settings(), "groq_api_key", "k")
    monkeypatch.setattr(ai_tasks, "groq_chat", chat_script({
        "generate": GEN, "solve": "ОТВЕТ: 2",
        "classify": {"topic": "Кинематика", "skills": ["Относительная скорость", "встречное движение"], "difficulty": 3,
                     "option_notes": ["a", "верно", "c"]}}))

    x = (await client.post(f"/api/admin/content/tasks/{proto['id']}/classify", headers=admin)).json()
    assert x["skills"] == ["относительная скорость", "встречное движение"] and x["difficulty"] == 3
    assert x["option_notes"] == BASE["option_notes"]  # existing notes are kept

    ids = []
    for _ in range(2):
        r = await client.post(f"/api/admin/content/tasks/{proto['id']}/analog", json={}, headers=admin)
        assert r.status_code == 200, r.text
        a = r.json()
        assert a["status"] == "ok" and a["task"]["origin"] == "ai" and not a["task"]["is_published"]
        assert a["task"]["cluster_id"] == proto["id"] and a["task"]["answer"] == ["1"] and a["task"]["ai_meta"]["status"] == "ok"
        ids.append(a["task"]["id"])
    group = (await client.get(f"/api/admin/content/tasks?subject_id=physics&cluster_id={proto['id']}", headers=admin)).json()
    assert group["total"] == 3
    topics = [t["title"] for t in (await client.get("/api/admin/content/topics?subject_id=physics", headers=admin)).json()]
    assert "Относительность движения" in topics

    usage = (await client.get("/api/admin/content/ai-usage", headers=admin)).json()
    kinds = {r["key"]: r for r in usage["by_kind"]}
    assert kinds["analog"]["requests"] == 2 and kinds["classify"]["requests"] == 1
    assert usage["total"]["cost_usd"] > 0 and usage["total"]["prompt_tokens"] == 1000 * 5


async def test_student_generates_analog(client, monkeypatch):  # noqa: F811
    _, admin = await login(client, "admin@b.com", admin=True)
    uid, h = await login(client)
    proto, analog, unrelated = await setup(client, admin)
    await client.post("/api/trainer/answer", json={"task_id": unrelated["id"], "answer": ["0"]}, headers=h)
    mid = (await client.get("/api/mistakes?subject=physics", headers=h)).json()["items"][0]["id"]
    assert (await client.post(f"/api/mistakes/{mid}/generate", headers=h)).status_code == 503  # AI off

    monkeypatch.setattr(get_settings(), "groq_api_key", "k")
    monkeypatch.setattr(ai_tasks, "groq_chat", chat_script({"generate": GEN, "solve": "ОТВЕТ: 2", "classify": {}}))
    rv = (await client.get("/api/mistakes/next?subject=physics", headers=h)).json()
    assert rv["task"] is None and rv["can_generate"] is True
    r = await client.post(f"/api/mistakes/{mid}/generate", headers=h)
    assert r.status_code == 200, r.text
    new = r.json()["task"]
    assert new["topic_id"] == unrelated["topic_id"] and "answer" not in new  # student topic kept, no answer leak
    async with SessionLocal() as s:
        row = await s.scalar(select(AiRequest).where(AiRequest.user_id == uid))
        assert row.kind == "student_analog" and row.cost_micros > 0
    # the generated task is a real analog now: it joins the group and counts as an AI request of the plan
    assert (await client.get("/api/me/limits", headers=h)).json()["daily_ai"]["used"] == 1

    # an unverified generation is rejected (but still billed)
    monkeypatch.setattr(ai_tasks, "groq_chat", chat_script({"generate": GEN, "solve": "ОТВЕТ: 3", "classify": {}}))
    assert (await client.post(f"/api/mistakes/{mid}/generate", headers=h)).status_code == 502
    assert (await client.get("/api/me/limits", headers=h)).json()["daily_ai"]["used"] == 2


async def test_parent_sees_child_mistakes(client):  # noqa: F811
    _, admin = await login(client, "admin@b.com", admin=True)
    proto, *_ = await setup(client, admin)
    _, ph = await login(client, "p@b.com", role="parent")
    r = await client.post("/api/family/children", json={"full_name": "Кid", "username": "kid1", "password": "secret123"}, headers=ph)
    assert r.status_code == 201, r.text
    kid = r.json()["id"]
    assert (await client.get(f"/api/mistakes/summary?student_id={kid}", headers=ph)).json() == {"open": 0, "due": 0, "resolved": 0}
