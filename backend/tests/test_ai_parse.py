import io
import json

import pytest
from PIL import Image
from test_learning import client, login  # noqa: F401  (sets the test DB env before the app is imported)

from app import ai_parse, ai_tasks
from app.ai_tasks import Source
from app.config import get_settings

SUBJ = "Физика"


def png(w=400, h=200):
    img = Image.new("RGB", (w, h), "white")
    for x in range(280, 380):
        for y in range(60, 140):
            img.putpixel((x, y), (30, 30, 30))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def task(**kw):
    base = {"continues_previous": False, "label": "17", "source": "РЕШУ ЦТ № 3224", "kind": "short",
            "text": "Сила давления увеличилась на $\\Delta F$, равное … Н.", "options": [], "answer": ["48"],
            "solution": "$\\Delta F = 4mg = 48$ Н.", "figs": [],
            "figures": [{"box": [250, 50, 390, 150], "id": "", "description": "сосуд на сетке"}]}
    return {**base, **kw}


def fake_chat(vision=None, completed=None, solved=None):
    calls = []

    async def chat(messages, **kw):
        step = ("vision" if kw.get("model") == get_settings().groq_vision_model
                else "solve" if kw.get("tools") or not kw.get("schema") else "completed")
        calls.append((step, messages))
        out = {"vision": vision, "completed": completed, "solve": solved}[step]
        if callable(out):
            out = out(messages)
        return {"content": out if isinstance(out, str) else json.dumps(out, ensure_ascii=False)}

    return chat, calls


def comp(**kw):
    base = {"kind": "short", "answer": ["48"], "solution": "", "topic": "Гидростатика",
            "skills": ["давление на дно"], "difficulty": 3, "option_notes": []}
    return {**base, **kw}


# ---- pure helpers ----

def test_clusters_group_drawings_and_labels():
    draws = [(100, 100, 200, 200), (105, 105, 120, 120), (500, 500, 510, 510)]
    texts = [(90, 85, 140, 98)]  # just above the cluster — an axis label
    cl = ai_parse._clusters(draws, texts)
    assert cl == [(90.0, 85.0, 200.0, 200.0)]  # the 10px drawing is not a figure, the label is absorbed


def test_figure_box_by_id_and_model_box():
    pg = ai_parse.Page(Image.new("RGB", (400, 200)), draws=[(280, 60, 380, 140)],
                     clusters=[(275.0, 55.0, 385.0, 145.0)])
    x0, y0, x1, y1 = ai_parse.figure_box(pg, {"id": "1", "box": []})
    assert (x0, y0, x1, y1) == (267, 47, 392, 152)  # cluster + margin
    box = ai_parse.figure_box(pg, {"id": "", "box": [270, 50, 395, 150]})
    assert (box[0], box[2]) == (272, 387)  # snapped to the drawing, plus margin
    assert ai_parse.figure_box(pg, {"id": "9", "box": []}) is None


def test_merge_continuation():
    pg = ai_parse.Page(Image.new("RGB", (10, 10)))
    items = [
        (pg, task(label="5", options=["1) a", "2) b"], kind="single", answer=["2"])),
        (pg, task(continues_previous=True, label="", source="", text="продолжение условия.",
                  options=["3) c"], kind="single", answer=[], solution="конец решения.")),
    ]
    (m,) = ai_parse.merge(items)
    assert m["text"].endswith("продолжение условия.") and len(m["options"]) == 3 and m["answer"] == ["2"]
    row = ai_parse.normalize(m, SUBJ)
    assert row.options == ["a", "b", "c"] and row.answer == ["1"] and row.solution.endswith("конец решения.")


def test_normalize_answers_and_odd_chars():
    single = ai_parse.normalize(task(kind="single", options=["10", "20", "30"], answer=["2"]), SUBJ)
    assert single.answer == ["1"] and single.kind == "single"
    multi = ai_parse.normalize(task(kind="multiple", options=["a", "b", "c", "d"], answer=["14"]), SUBJ)
    assert multi.answer == ["0", "3"]
    short = ai_parse.normalize(task(answer=["2,5"]), SUBJ)
    assert short.answer == ["2,5"]
    weird = ai_parse.normalize(task(text="скорость \x0f_x, задание \x03 7"), SUBJ)
    assert "\x0f" not in weird.text and "\x03" not in weird.text and "№ 7" in weird.text


# ---- completion ----

async def test_complete_keeps_source_answer_and_solution(monkeypatch):
    chat, _ = fake_chat(completed=comp(answer=["48"]))
    monkeypatch.setattr(ai_parse, "groq_chat", chat)
    src = Source(subject=SUBJ, part="B", kind="short", text="…", answer=["48"], solution="исходное решение")
    res = await ai_parse.complete(src, "сосуд")
    assert res.status == "ok" and res.answer == ["48"] and not res.answer_ai
    assert res.solution == "исходное решение" and not res.solution_ai
    assert res.topic == "Гидростатика" and res.difficulty == 3


async def test_complete_flags_source_mismatch(monkeypatch):
    chat, _ = fake_chat(completed=comp(answer=["42"]))
    monkeypatch.setattr(ai_parse, "groq_chat", chat)
    src = Source(subject=SUBJ, part="B", kind="short", text="…", answer=["48"])
    res = await ai_parse.complete(src, "")
    assert res.status == "mismatch" and res.answer == ["48"] and res.ai_answer == "42" and res.notes


async def test_complete_solves_missing_answer(monkeypatch):
    chat, calls = fake_chat(completed=comp(answer=["48"], solution="решение ИИ"), solved="ОТВЕТ: 48")
    monkeypatch.setattr(ai_parse, "groq_chat", chat)
    chat2, _ = fake_chat(solved="ОТВЕТ: 48")

    async def both(messages, **kw):  # schema → complete, tools/no schema → solve
        return await (chat if kw.get("schema") else chat2)(messages, **kw)

    monkeypatch.setattr(ai_tasks, "groq_chat", both)
    src = Source(subject=SUBJ, part="B", kind="short", text="…")
    res = await ai_parse.complete(src, "")
    assert res.status == "ok" and res.answer_ai and res.solution_ai
    assert res.answer == ["48"] and res.solver == "48" and res.solution == "решение ИИ"
    assert "ответ" not in calls[0][1][-1]["content"].lower().split("задание")[0]


# ---- endpoints ----

async def test_parse_and_complete_endpoints(client, monkeypatch):  # noqa: F811
    _, admin = await login(client, "admin@b.com", admin=True)
    await client.post("/api/admin/content/subjects", json={"id": "physics", "name": "Физика"}, headers=admin)
    monkeypatch.setattr(get_settings(), "groq_api_key", "")
    assert (await client.post("/api/admin/content/tasks/parse-file", content=png(), headers=admin)).status_code == 503
    monkeypatch.setattr(get_settings(), "groq_api_key", "k")

    r = await client.post("/api/admin/content/tasks/parse-file", content=png(), headers=admin)
    assert r.status_code == 200 and r.json()["pages"] == 1
    fid = r.json()["file_id"]

    monkeypatch.setattr(ai_parse.storage, "enabled", lambda: True)
    saved = {}

    async def put(key, data, ctype):
        saved[key] = (data, ctype)

    monkeypatch.setattr(ai_parse.storage, "put", put)
    chat, _ = fake_chat(vision={"tasks": [task()]})
    monkeypatch.setattr(ai_parse, "groq_chat", chat)
    r = await client.post(f"/api/admin/content/tasks/parse-file/{fid}/pages/1?subject_id=physics", headers=admin)
    assert r.status_code == 200, r.text
    (row,) = r.json()["tasks"]
    assert row["answer"] == ["48"] and row["label"] == "17" and list(saved.values())[0][1] == "image/png"
    assert row["image_url"].startswith("/api/task-images/") and row["figure_note"]

    chat, _ = fake_chat(completed=comp(answer=["48"]))
    monkeypatch.setattr(ai_parse, "groq_chat", chat)
    body = {"subject_id": "physics", "kind": "short", "text": row["text"], "answer": ["48"], "solution": "есть"}
    r = await client.post("/api/admin/content/tasks/ai-complete", json=body, headers=admin)
    assert r.status_code == 200 and r.json()["status"] == "ok" and r.json()["meta"]["parse"]

    _, h = await login(client)
    assert (await client.post("/api/admin/content/tasks/parse-file", content=png(), headers=h)).status_code in (401, 403)
