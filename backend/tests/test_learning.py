import os

os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///./test.db")
os.environ.setdefault("RATE_LIMIT_ENABLED", "false")

import uuid  # noqa: E402
from datetime import timedelta  # noqa: E402

import httpx  # noqa: E402
import pytest  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app import edu  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Attempt, ExamSession, Task, User, now  # noqa: E402
from app.security import create_email_token  # noqa: E402


@pytest.fixture
async def client():
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.drop_all)
        await c.run_sync(Base.metadata.create_all)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as ac:
        yield ac


async def login(client, email="s@b.com", admin=False, role="student"):
    await client.post("/api/auth/register", json={"email": email, "password": "secret123", "accept_terms": True, "role": role})
    async with SessionLocal() as s:
        u = await s.scalar(select(User).where(User.email == email))
        u.is_admin = admin
        await s.commit()
        uid = u.id
    r = await client.post("/api/auth/verify-email", json={"token": create_email_token(str(uid))})
    from app.security import create_admin_token
    return uid, {"Authorization": "Bearer " + (create_admin_token() if admin else r.json()["access_token"])}


CHOICE = {"part": "A", "kind": "single", "text": "$2+2=$?", "options": ["3", "4", "5"], "answer": ["1"],
          "solution": "Два плюс два — четыре.", "is_published": True}
SHORT = {"part": "B", "kind": "short", "text": "Найдите $x$: $2x=3$", "answer": ["1,5"], "solution": "x = 1.5", "is_published": True}


async def setup_content(client, admin, n_choice=3, n_short=2):
    r = await client.post("/api/admin/content/subjects", json={"id": "math", "name": "Математика"}, headers=admin)
    assert r.status_code == 201
    topic = (await client.post("/api/admin/content/topics", json={"subject_id": "math", "title": "Арифметика"}, headers=admin)).json()
    ids = []
    for i in range(n_choice):
        r = await client.post("/api/admin/content/tasks", json={**CHOICE, "subject_id": "math", "topic_id": topic["id"], "text": f"Задание {i}"}, headers=admin)
        assert r.status_code == 201, r.text
        ids.append(r.json()["id"])
    for _ in range(n_short):
        ids.append((await client.post("/api/admin/content/tasks", json={**SHORT, "subject_id": "math", "topic_id": topic["id"]}, headers=admin)).json()["id"])
    return topic, ids


async def test_topic_theory_admin_edit_and_student_read(client):
    _, admin = await login(client, "admin@b.com", admin=True)
    _, student = await login(client)
    topic, _ = await setup_content(client, admin, 0, 0)
    rows = [{"name": "Скорость", "formula": "$v=s/t$", "note": "При равномерном движении"}]
    guide = [{"title": "Суть", "body": "Скорость — путь за единицу времени."},
             {"title": "Как решать", "body": "Переведи время в секунды и вычисли $v=s/t$."}]
    url = f"/api/admin/content/topics/{topic['id']}"
    assert (await client.patch(url, json={"theory": rows}, headers=student)).status_code == 403
    assert (await client.patch(url, json={"theory": [{"name": "", "formula": "x"}]}, headers=admin)).status_code == 422
    assert (await client.patch(url, json={"guide": [{"title": "Суть", "body": ""}]}, headers=admin)).status_code == 422
    edited = await client.patch(url, json={"chapter": "Механика", "theory": rows, "guide": guide}, headers=admin)
    assert edited.status_code == 200, edited.text
    assert edited.json()["theory"] == rows and edited.json()["guide"] == guide
    listed = (await client.get("/api/admin/content/topics?subject_id=math", headers=admin)).json()[0]
    assert listed["theory"] == rows and listed["guide"] == guide
    visible = (await client.get("/api/subjects", headers=student)).json()[0]["topics"][0]
    assert visible["chapter"] == "Механика" and visible["theory"] == rows and visible["guide"] == guide
    renamed = (await client.patch(url, json={"title": "Скорость"}, headers=admin)).json()
    assert renamed["theory"] == rows and renamed["guide"] == guide


async def test_admin_task_validation_and_access(client):
    _, admin = await login(client, "admin@b.com", admin=True)
    _, student = await login(client)
    assert (await client.get("/api/admin/content/subjects", headers=student)).status_code == 403
    topic, ids = await setup_content(client, admin, 1, 0)
    bad = [
        {**CHOICE, "options": ["one"]},                     # too few options
        {**CHOICE, "answer": ["7"]},                        # index out of range
        {**CHOICE, "answer": ["0", "1"]},                   # two answers for single choice
        {**SHORT, "answer": [" "]},                         # empty short answer
    ]
    for body in bad:
        assert (await client.post("/api/admin/content/tasks", json={**body, "subject_id": "math"}, headers=admin)).status_code == 422
    assert (await client.post("/api/admin/content/tasks", json={**CHOICE, "subject_id": "nope"}, headers=admin)).status_code == 404
    r = await client.put(f"/api/admin/content/tasks/{ids[0]}", json={**CHOICE, "subject_id": "math", "topic_id": topic["id"], "kind": "multiple",
                                                                    "answer": ["2", "0"], "is_published": False}, headers=admin)
    assert r.json()["answer"] == ["0", "2"] and not r.json()["is_published"]
    lst = (await client.get("/api/admin/content/tasks?subject_id=math&published=false", headers=admin)).json()
    assert lst["total"] == 1
    assert (await client.get("/api/admin/content/topics?subject_id=math", headers=admin)).json()[0]["tasks"] == 1
    assert (await client.delete(f"/api/admin/content/topics/{topic['id']}", headers=admin)).status_code == 204
    assert (await client.get(f"/api/admin/content/tasks/{ids[0]}", headers=admin)).json()["topic_id"] is None


async def test_tasks_import(client):
    _, admin = await login(client, "admin@b.com", admin=True)
    await setup_content(client, admin, 0, 0)  # subject "math" + topic "Арифметика"
    rows = [
        {"number": "A1", "topic": "Арифметика", "kind": "single", "text": "2+2?", "options": ["3", "4"], "answer": ["1"], "is_published": True},
        {"number": "B9", "topic": "Новая тема", "kind": "short", "text": "log2 32?", "answer": ["5"]},
        {"number": "A15", "topic": "", "kind": "single", "text": "hard", "options": ["a", "b"], "answer": ["0"]},
        {"number": "X7", "topic": "", "kind": "single", "text": "bad", "options": ["a", "b"], "answer": ["0"]},
    ]
    r = await client.post("/api/admin/content/tasks/import", json={"subject_id": "math", "items": rows}, headers=admin)
    assert r.status_code == 200
    res = r.json()
    assert [x["ok"] for x in res] == [True, True, True, False]
    assert res[3]["error"]
    got = (await client.get("/api/admin/content/tasks?subject_id=math&limit=10", headers=admin)).json()["items"]
    by_text = {x["text"]: x for x in got}
    assert by_text["2+2?"]["difficulty"] == 1 and by_text["hard"]["difficulty"] == 3 and by_text["log2 32?"]["difficulty"] == 3
    topics = {x["title"]: x["id"] for x in (await client.get("/api/admin/content/topics?subject_id=math", headers=admin)).json()}
    assert "Новая тема" in topics
    assert by_text["log2 32?"]["topic_id"] == topics["Новая тема"]
    assert by_text["2+2?"]["topic_id"] is not None and by_text["hard"]["topic_id"] is None
    # repeated import reuses the topic instead of duplicating it
    await client.post("/api/admin/content/tasks/import", json={"subject_id": "math", "items": [rows[1]]}, headers=admin)
    again = (await client.get("/api/admin/content/topics?subject_id=math", headers=admin)).json()
    assert [x["title"] for x in again].count("Новая тема") == 1


async def test_trainer_flow_limits_and_ai(client):
    _, admin = await login(client, "admin@b.com", admin=True)
    _, h = await login(client)
    topic, ids = await setup_content(client, admin)
    subjects = (await client.get("/api/subjects", headers=h)).json()
    assert subjects[0]["tasks"] == 5 and subjects[0]["topics"][0]["tasks"] == 5

    r = (await client.get("/api/trainer/next?subject=math", headers=h)).json()
    task = r["task"]
    assert r["left"] == 20 and "answer" not in task and "solution" not in task

    # AI needs an answer first
    assert (await client.post(f"/api/tasks/{task['id']}/explain", json={}, headers=h)).status_code == 400
    wrong = ["0"] if task["kind"] == "single" else ["2"]
    r = (await client.post("/api/trainer/answer", json={"task_id": task["id"], "answer": wrong}, headers=h)).json()
    assert r["correct"] is False and r["left"] == 19 and r["solution"]
    r = (await client.post(f"/api/tasks/{task['id']}/explain", json={"question": "почему?"}, headers=h)).json()
    assert r["demo"] and r["left"] == 2 and "почему?" in r["text"]

    # wrong ones come back after unseen ones are exhausted; the short answer accepts "1.5" for "1,5"
    seen = {task["id"]}
    for _ in range(4):
        nxt = (await client.get(f"/api/trainer/next?subject=math&exclude={task['id']}", headers=h)).json()["task"]
        assert nxt["id"] not in seen
        seen.add(nxt["id"])
        ans = ["1.5"] if nxt["kind"] == "short" else ["1"]
        assert (await client.post("/api/trainer/answer", json={"task_id": nxt["id"], "answer": ans}, headers=h)).json()["correct"]
    assert (await client.get("/api/trainer/next?subject=math", headers=h)).json()["task"]["id"] == task["id"]

    # free plan: 20 trainer answers a day, 3 AI explanations
    async with SessionLocal() as s:
        uid = (await s.scalar(select(User).where(User.email == "s@b.com"))).id
        s.add_all([Attempt(user_id=uid, task_id=uuid.UUID(task["id"]), subject_id="math", answer=["1"], correct=True) for _ in range(15)])
        await s.commit()
    r = (await client.get("/api/trainer/next?subject=math", headers=h)).json()
    assert r["task"] is None and r["left"] == 0
    assert (await client.post("/api/trainer/answer", json={"task_id": task["id"], "answer": ["1"]}, headers=h)).status_code == 402
    for left in (1, 0):
        assert (await client.post(f"/api/tasks/{task['id']}/explain", json={}, headers=h)).json()["left"] == left
    assert (await client.post(f"/api/tasks/{task['id']}/explain", json={}, headers=h)).status_code == 402
    limits = (await client.get("/api/me/limits", headers=h)).json()
    assert limits["daily_tasks"] == {"limit": 20, "used": 20, "left": 0} and limits["plan"]["id"] == "free"

    st = (await client.get("/api/stats", headers=h)).json()
    assert st["streak"] == 1 and st["today"] == 20 and st["subjects"][0]["topics"][0]["total"] == 5
    assert st["subjects"][0]["forecast"] is not None


async def test_exam_session(client):
    _, admin = await login(client, "admin@b.com", admin=True)
    _, h = await login(client)
    _, other = await login(client, "o@b.com")
    _, ids = await setup_content(client, admin)
    r = await client.post("/api/admin/content/variants/generate", json={"subject_id": "math", "title": "Вариант 1", "part_a": 3, "part_b": 2, "minutes": 60}, headers=admin)
    assert r.status_code == 201, r.text
    vid = r.json()["id"]
    assert (await client.post("/api/admin/content/variants/generate", json={"subject_id": "math", "title": "x", "part_a": 9}, headers=admin)).status_code == 400
    assert (await client.get("/api/exams", headers=h)).json() == []  # draft
    await client.patch(f"/api/admin/content/variants/{vid}", json={"is_published": True}, headers=admin)
    v2 = (await client.post("/api/admin/content/variants", json={"subject_id": "math", "title": "Вариант 2", "task_ids": ids[:2], "is_published": True}, headers=admin)).json()

    s = (await client.post(f"/api/exams/{vid}/start", headers=h)).json()
    assert len(s["tasks"]) == 5 and s["result"] is None and s["tasks"][0]["part"] == "A"
    assert (await client.post(f"/api/exams/{vid}/start", headers=h)).json()["id"] == s["id"]  # resumes
    assert (await client.get(f"/api/exams/sessions/{s['id']}", headers=other)).status_code == 404

    for task in s["tasks"]:
        ans = ["1.5"] if task["kind"] == "short" else ["1"]
        assert (await client.put(f"/api/exams/sessions/{s['id']}/answers", json={"task_id": task["id"], "answer": ans}, headers=h)).status_code == 204
    first = s["tasks"][0]["id"]
    await client.put(f"/api/exams/sessions/{s['id']}/answers", json={"task_id": first, "answer": ["0"]}, headers=h)
    assert (await client.put(f"/api/exams/sessions/{s['id']}/answers", json={"task_id": "00000000-0000-0000-0000-000000000000", "answer": ["1"]}, headers=h)).status_code == 404

    done = (await client.post(f"/api/exams/sessions/{s['id']}/finish", headers=h)).json()
    res = done["result"]
    assert (res["correct"], res["total"], res["score"]) == (4, 5, 80)
    assert res["review"][first]["correct"] is False and res["review"][first]["correct_answer"] == ["1"]
    assert (await client.put(f"/api/exams/sessions/{s['id']}/answers", json={"task_id": first, "answer": ["1"]}, headers=h)).status_code == 409
    lst = {v["id"]: v for v in (await client.get("/api/exams?subject=math", headers=h)).json()}
    assert lst[vid]["best_score"] == 80 and lst[vid]["attempts"] == 1

    # free plan: one mock exam per week
    assert (await client.post(f"/api/exams/{v2['id']}/start", headers=h)).status_code == 402
    hist = (await client.get("/api/exams/sessions", headers=h)).json()
    assert [x["score"] for x in hist] == [80]

    # an expired session is graded automatically
    s2 = (await client.post(f"/api/exams/{v2['id']}/start", headers=other)).json()
    async with SessionLocal() as db:
        es = await db.get(ExamSession, uuid.UUID(s2["id"]))
        es.deadline = now() - timedelta(minutes=5)
        await db.commit()
    r = (await client.get(f"/api/exams/sessions/{s2['id']}", headers=other)).json()
    assert r["finished_at"] and r["result"]["score"] == 0


async def test_family_children_billing_and_invites(client):
    _, admin = await login(client, "admin@b.com", admin=True)
    await setup_content(client, admin)
    pid, parent = await login(client, "p@b.com", role="parent")
    _, student = await login(client)
    _, stranger = await login(client, "x@b.com", role="parent")

    assert (await client.get("/api/family/children", headers=student)).status_code == 403
    body = {"full_name": "Аня", "username": "Anya.2010", "password": "secret123"}
    assert (await client.post("/api/family/children", json={**body, "username": "a@"}, headers=parent)).status_code == 422
    child = (await client.post("/api/family/children", json=body, headers=parent)).json()
    assert child["username"] == "anya.2010" and child["managed"] and child["plan"]["id"] == "free"
    assert (await client.post("/api/family/children", json=body, headers=parent)).status_code == 409

    # the child signs in with the login
    r = await client.post("/api/auth/login", json={"email": "ANYA.2010", "password": "secret123"})
    assert r.status_code == 200 and r.json()["user"]["parent_id"] == str(pid) and r.json()["user"]["email"] is None
    ch = {"Authorization": "Bearer " + r.json()["access_token"]}
    task = (await client.get("/api/trainer/next?subject=math", headers=ch)).json()["task"]
    await client.post("/api/trainer/answer", json={"task_id": task["id"], "answer": ["1"]}, headers=ch)

    # parent sees progress, a stranger doesn't
    assert (await client.get(f"/api/stats?student_id={child['id']}", headers=parent)).json()["total"] == 1
    assert (await client.get(f"/api/stats?student_id={child['id']}", headers=stranger)).status_code == 404
    assert (await client.get("/api/family/children", headers=parent)).json()[0]["week"] == 1

    # parent pays for the child: the child gets the plan, the parent sees the payment
    r = await client.post("/api/billing/checkout", json={"plan": "standard", "student_id": child["id"]}, headers=parent)
    url = httpx.URL(r.json()["url"])
    await client.post(url.path, content="result=ok&save_card=1", headers={"content-type": "application/x-www-form-urlencoded"})
    assert (await client.get("/api/billing", headers=ch)).json()["plan"]["id"] == "standard"
    assert (await client.get(f"/api/billing?student_id={child['id']}", headers=parent)).json()["subscription"]["has_card"]
    assert (await client.get("/api/billing", headers=parent)).json()["plan"]["id"] == "free"
    assert len((await client.get("/api/billing/payments", headers=parent)).json()) == 1
    assert (await client.post("/api/billing/checkout", json={"plan": "standard", "student_id": child["id"]}, headers=stranger)).status_code == 404
    assert (await client.get("/api/me/limits", headers=ch)).json()["daily_tasks"]["limit"] is None

    # a student with their own account invites a parent
    assert (await client.post("/api/family/invite", headers=parent)).status_code == 403
    inv = (await client.post("/api/family/invite", headers=student)).json()
    assert "/family/link?token=" in inv["url"]
    assert (await client.post("/api/family/link", json={"token": "bad"}, headers=parent)).status_code == 400
    assert (await client.post("/api/family/link", json={"token": inv["token"]}, headers=student)).status_code == 403
    linked = (await client.post("/api/family/link", json={"token": inv["token"]}, headers=parent)).json()
    assert not linked["managed"]
    assert (await client.post("/api/family/link", json={"token": inv["token"]}, headers=stranger)).status_code == 409
    assert (await client.get("/api/family/parent", headers=student)).json()["email"] == "p@b.com"
    assert (await client.patch("/api/me", json={"role": "student"}, headers=parent)).status_code == 400
    assert (await client.patch("/api/me", json={"role": "parent"}, headers=student)).status_code == 400

    # deleting the parent removes the account they created and unlinks the independent one
    assert (await client.request("DELETE", "/api/me", json={"password": "secret123"}, headers=parent)).status_code == 204
    async with SessionLocal() as s:
        names = sorted(u.email or u.username for u in (await s.scalars(select(User))).all())
        assert "anya.2010" not in names and "s@b.com" in names
        assert (await s.scalar(select(User).where(User.email == "s@b.com"))).parent_id is None
        assert not (await s.scalars(select(Attempt).where(Attempt.user_id == uuid.UUID(child["id"])))).all()


def test_check_and_forecast():
    t = Task(kind="short", answer=["Ёлка", "3,50"], options=[])
    assert edu.check(t, [" елка "]) and edu.check(t, ["3.5"]) and not edu.check(t, [""]) and not edu.check(t, ["4"])
    m = Task(kind="multiple", answer=["0", "2"], options=["a", "b", "c"])
    assert edu.clean_answer(m, ["2", "0", "9", "2"]) == ["0", "2"] and edu.check(m, ["0", "2"]) and not edu.check(m, ["0"])
    assert edu.forecast([], [True] * 5) is None
    assert edu.forecast([60, 80], []) == 70 and edu.forecast([70], [True] * 10) == 79
