import json

import pytest
from test_learning import client, login  # noqa: F401  (sets the test DB env before the app is imported)

from app import ai_tasks
from app.ai_tasks import Source, close, fmt, parse_number, render_plot, safe_eval
from app.config import get_settings

EMPTY_PLOT = {"x_label": "", "y_label": "", "series": [], "marks": []}


def gen(**kw):
    base = {
        "mode": "numeric", "kind": "short", "text": "Тело падает с высоты $h = 20$ м. Время падения … с.",
        "options": [], "option_notes": [], "answer": ["2"],
        "params": [{"name": "h", "value": 20, "unit": "м"}, {"name": "g", "value": 10, "unit": "м/с²"}],
        "answer_expr": "sqrt(2*h/g)", "solution": "$t = \\sqrt{2h/g} = 2$ с.",
        "image": {"strategy": "none", "plot": EMPTY_PLOT, "note": ""}, "changes": "Новые числа.",
        "topic": "Кинематика", "skills": ["Свободное падение", "свободное падение", "время падения."], "difficulty": 2,
    }
    return {**base, **kw}


def test_safe_eval_and_numbers():
    assert safe_eval("sqrt(2*h/g)", {"h": 20, "g": 10}) == 2
    assert round(safe_eval("v*cosd(60)", {"v": 10}), 9) == 5
    for bad in ("__import__('os')", "h.real", "open('x')", "2**1000", "[1][0]", "lambda: 1"):
        with pytest.raises(Exception):
            safe_eval(bad, {"h": 1})
    assert parse_number("0,25 Вб") == 0.25
    assert parse_number("$2{,}5 \\cdot 10^{3}$ Дж") == 2500
    assert parse_number("−4 м/с") == -4
    assert parse_number("только A") is None
    assert fmt(30.0000001) == "30" and fmt(2.5) == "2,5" and close(1.0, 1.001)


def test_render_plot_escapes_and_draws():
    svg = render_plot({"x_label": "t, с", "y_label": "υ, м/с <script>", "series": [{"label": "", "points": [[0, 0], [2, 4], [6, 4]]}],
                       "marks": [{"x": 2, "y": 4, "label": "A"}]})
    assert svg.startswith("<svg") and "<polyline" in svg and "&lt;script&gt;" in svg and "<script>" not in svg
    assert render_plot(EMPTY_PLOT) is None


def fake_chat(script):
    """groq_chat stand-in: answers per step (detected by schema/tools) from `script`, records the calls."""
    calls = []

    async def chat(messages, **kw):
        step = "solve" if kw.get("tools") or not kw.get("schema") else "vision" if kw.get("model") == get_settings().groq_vision_model else "generate"
        calls.append((step, messages))
        out = script[step].pop(0) if isinstance(script[step], list) else script[step]
        return {"content": out if isinstance(out, str) else json.dumps(out, ensure_ascii=False)}

    return chat, calls


async def test_rewrite_verified_and_retry(monkeypatch):
    src = Source(subject="Физика", part="B", kind="short", text="Тело падает с высоты 45 м…", answer=["3"])
    # first version: stated answer contradicts the blind solver → retried with feedback; second one agrees
    chat, calls = fake_chat({"generate": [gen(answer=["5"], answer_expr="h/g*2"), gen()],
                             "solve": ["Решение…\nОТВЕТ: 2", "Решение…\nОТВЕТ: 2"]})
    monkeypatch.setattr(ai_tasks, "groq_chat", chat)
    res = await ai_tasks.rewrite(src)
    assert res.status == "ok" and res.answer == ["2"] and res.computed == "2" and res.kind == "short"
    assert [c[0] for c in calls] == ["generate", "solve", "generate", "solve"]
    assert "не прошла проверку" in calls[2][1][1]["content"]
    assert "ответ" not in calls[1][1][1]["content"].lower().split("условие")[0]  # solver never sees the answer


async def test_rewrite_fixes_answer_from_formula(monkeypatch):
    src = Source(subject="Физика", part="B", kind="short", text="…", answer=["3"])
    chat, _ = fake_chat({"generate": [gen(answer=["20"])], "solve": ["ОТВЕТ: 2"]})
    monkeypatch.setattr(ai_tasks, "groq_chat", chat)
    res = await ai_tasks.rewrite(src, attempts=1)
    assert res.status == "ok" and res.answer == ["2"] and res.notes


async def test_rewrite_choice_and_plot(monkeypatch):
    monkeypatch.setattr(ai_tasks.storage, "enabled", lambda: True)
    saved = {}

    async def put(key, data, ctype):
        saved[key] = (data, ctype)

    monkeypatch.setattr(ai_tasks.storage, "put", put)
    plot = {"x_label": "t, с", "y_label": "υ, м/с", "series": [{"label": "", "points": [[0, 2], [4, 10]]}], "marks": []}
    g = gen(kind="single", text="По графику найдите ускорение тела.", options=["1 м/с²", "2 м/с²", "3 м/с²", "4 м/с²", "8 м/с²"],
            option_notes=["", "верно", "", "", ""], answer=["2"], params=[], answer_expr="(10-2)/4",
            image={"strategy": "plot", "plot": plot, "note": ""})
    chat, calls = fake_chat({"generate": [g], "solve": ["ОТВЕТ: 2) 2 м/с²"]})
    monkeypatch.setattr(ai_tasks, "groq_chat", chat)
    res = await ai_tasks.rewrite(Source(subject="Физика", part="A", kind="single", text="…", options=["a", "b"], answer=["0"]))
    assert res.status == "ok" and res.answer == ["1"] and res.image_strategy == "plot"
    assert res.image_url.endswith(".svg") and list(saved.values())[0][1] == "image/svg+xml"
    assert "(4; 10)" in calls[1][1][1]["content"]  # the solver gets the plot as text


async def test_rewrite_endpoint(client, monkeypatch):  # noqa: F811
    _, admin = await login(client, "admin@b.com", admin=True)
    await client.post("/api/admin/content/subjects", json={"id": "physics", "name": "Физика"}, headers=admin)
    body = {"subject_id": "physics", "part": "B", "kind": "short", "text": "…", "answer": ["3"]}
    monkeypatch.setattr(get_settings(), "groq_api_key", "")
    assert (await client.post("/api/admin/content/tasks/ai-rewrite", json=body, headers=admin)).status_code == 503
    monkeypatch.setattr(get_settings(), "groq_api_key", "k")
    chat, _ = fake_chat({"generate": [gen()], "solve": ["ОТВЕТ: 2"]})
    monkeypatch.setattr(ai_tasks, "groq_chat", chat)
    r = await client.post("/api/admin/content/tasks/ai-rewrite", json=body, headers=admin)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "ok" and r.json()["answer"] == ["2"]
    _, h = await login(client)
    assert (await client.post("/api/admin/content/tasks/ai-rewrite", json=body, headers=h)).status_code in (401, 403)


def test_plot_helpers_and_decimal_comma():
    assert ai_tasks.axis_label("v_x, м/с") == "υₓ, м/с"
    assert ai_tasks.axis_label(r"$\upsilon_x$, м/с") == "υₓ, м/с"
    assert ai_tasks.axis_label("p_0, кПа") == "p₀, кПа" and ai_tasks.axis_label("V, л") == "V, л"
    plot = {"series": [{"label": "", "points": [[0, 2], [1.5, -0.5], [3, 1], [5, -2]]}],
            "marks": [{"x": 1.5, "y": -0.5, "label": "A"}, {"x": 4.5, "y": -1, "label": "C"}]}
    problems = ai_tasks.plot_problems(plot)
    assert len(problems) == 1 and "Точка C" in problems[0]
    assert ai_tasks.decimal_comma("$t = 75/7.5$ с, т.е. 3.6 раза") == "$t = 75/7{,}5$ с, т.е. 3,6 раза"


def test_upsilon_only_inside_math():
    assert ai_tasks.upsilon(r"$v_1=72$ км/ч, $t = L/v$, $V = 2$ л, v вне формулы") == r"$\upsilon_1=72$ км/ч, $t = L/\upsilon$, $V = 2$ л, v вне формулы"


def test_latex_fix_restores_backslashes():
    src = r"от $20^{circ}\text{C}$ до $45^circ$, $c=2{,}4\cdot10^{3}$, $sqrt{2} cdot pi$; circ вне формулы"
    assert ai_tasks.latex_fix(src) == r"от $20^{\circ}\text{C}$ до $45^\circ$, $c=2{,}4\cdot10^{3}$, $\sqrt{2} \cdot \pi$; circ вне формулы"
