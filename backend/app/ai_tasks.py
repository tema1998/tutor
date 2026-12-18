"""AI rewriting of imported tasks into independent ones (admin CSV import), on Groq.

Pipeline (each step can be swapped without touching the others):
1. vision  — `groq_vision_model` reads the task picture: every label/number, plus graph points when it's a plot;
2. generate — `groq_model` (reasoning, strict JSON schema) writes a new task: new plot and numbers, the same skill and
   difficulty, distractors from typical mistakes, `params` + `answer_expr` (a formula for the answer), a picture strategy;
3. compute — the backend evaluates `answer_expr` with a whitelisted AST evaluator (never trust the model's arithmetic);
4. solve   — an independent call solves the new task blind (Python code execution) — it doesn't see the answer;
5. compare — the answer is accepted when the solver agrees (and the formula, if any); a disagreement gives the
   generator one more attempt with the findings, then the result is returned flagged for the admin.
Graphs are redrawn deterministically: the model describes the plot as data, `render_plot` draws the SVG.
"""
import ast
import html
import json
import logging
import math
import re
import uuid
from dataclasses import dataclass, field
from typing import Any

import httpx

from . import storage
from .ai import groq_chat
from .config import get_settings
from .i18n import t

log = logging.getLogger(__name__)


class RewriteError(Exception):
    pass


def enabled() -> bool:
    return bool(get_settings().groq_api_key)


# ---- JSON schemas (strict mode: every field required, no extra properties) ----

def _obj(props: dict[str, Any]) -> dict[str, Any]:
    return {"type": "object", "additionalProperties": False, "required": list(props), "properties": props}


_STR = {"type": "string"}
_NUM = {"type": "number"}
PLOT = _obj({
    "x_label": _STR, "y_label": _STR,
    "series": {"type": "array", "items": _obj({"label": _STR, "points": {"type": "array", "items": {"type": "array", "items": _NUM}}})},
    "marks": {"type": "array", "items": _obj({"x": _NUM, "y": _NUM, "label": _STR})},
})
VISION = _obj({
    "kind": {"type": "string", "enum": ["graph", "circuit", "diagram", "instrument", "table", "photo", "other"]},
    "has_data": {"type": "boolean"},
    "description": _STR,
    "plot": PLOT,
})
GENERATED = _obj({
    "mode": {"type": "string", "enum": ["numeric", "conceptual"]},
    "kind": {"type": "string", "enum": ["single", "multiple", "short"]},
    "text": _STR,
    "options": {"type": "array", "items": _STR},
    "option_notes": {"type": "array", "items": _STR},
    "answer": {"type": "array", "items": _STR},
    "params": {"type": "array", "items": _obj({"name": _STR, "value": _NUM, "unit": _STR})},
    "answer_expr": _STR,
    "solution": _STR,
    "image": _obj({"strategy": {"type": "string", "enum": ["none", "keep", "plot", "manual"]}, "plot": PLOT, "note": _STR}),
    "changes": _STR,
    "topic": _STR,
    "skills": {"type": "array", "items": _STR},
    "difficulty": {"type": "integer"},
})
CLASSIFIED = _obj({"topic": _STR, "skills": {"type": "array", "items": _STR}, "difficulty": {"type": "integer"},
                   "option_notes": {"type": "array", "items": _STR}})

# ---- prompts ----

CLASSIFY_RULES = """- topic — одна тема из списка тем предмета, слово в слово; если ни одна не подходит — короткое новое название темы;
- skills — 1–4 конкретных умения, которые проверяет задание: короткие фразы с маленькой буквы, без точки
  («перевод км/ч в м/с», «относительная скорость при встречном движении», «чтение графика υ(t)», «закон Архимеда»).
  Если в списке известных навыков есть подходящий — используй его формулировку дословно, новые придумывай, только
  если подходящих нет. Не пиши общие слова вроде «кинематика» или «решение задач»;
- difficulty — 1: одно действие, прямое применение формулы или факта; 2: два-три шага или связь двух законов;
  3: многошаговая, нестандартная задача или сложный анализ графика/схемы."""

GEN_SYSTEM = r"""Ты — опытный методист и составитель заданий централизованного тестирования и экзамена (ЦТ/ЦЭ) в Беларуси.
Тебе дают задание-образец из чужого сборника. Составь на его основе НОВОЕ независимое задание, которое можно
публиковать как собственное.

СОХРАНИ:
- проверяемый навык, тему, тип задания (kind) и сложность: то же число шагов решения, те же законы и формулы;
- формат: в части A — выбор ответа и столько же вариантов, сколько в образце (обычно 5); в части B — краткий ответ числом;
- если образец требует ответ в определённых единицах («… дм/с», «… кДж»), тоже требуй ответ в конкретных единицах
  (можно других — это хороший способ изменить задание).

ОБЯЗАТЕЛЬНО ИЗМЕНИ:
- сюжет и объекты: другие тела и ситуация из той же физической модели (поезда → автобус и велосипедист, лодка и
  течение, эскалатор…; подводная лодка → батискаф, рыба, торпеда…), другие обозначения; формулировку — своими словами,
  с другим порядком данных; не копируй из образца фрагменты длиннее 4 слов подряд, кроме стандартных терминов;
- все числовые данные: ни одно число из условия образца не должно остаться (кроме констант); в качественном задании — формулировку, текст и порядок вариантов (правильный вариант может
  оказаться под другим номером — это нормально);
- не упоминай образец, источник, номер задания и сборник.

ЧИСЛА (mode = "numeric"):
- данные реалистичны для выбранных объектов (автобус — около 12 м, поезд — сотни метров, человек — 50–90 кг);
- подбирай данные так, чтобы расчёт был «чистым»: в части B ответ — целое число (на ЦТ ответ всегда целый; если иначе
  нельзя — явно потребуй в условии округлить до целых);
- константы — как на ЦТ: g = 10 м/с², k = 9·10⁹ Н·м²/Кл², R = 8,31 Дж/(моль·К), N_A = 6,02·10²³ моль⁻¹,
  c = 3·10⁸ м/с, h = 6,63·10⁻³⁴ Дж·с, e = 1,6·10⁻¹⁹ Кл; если константа нужна для решения — приведи её значение в условии;
- params — все исходные величины и константы: name латиницей (v1, t, m, g…), value — число в тех единицах, в которых ты
  подставляешь его в answer_expr, unit — эта единица;
- answer_expr — одно выражение в синтаксисе Python, которое из params сразу даёт ответ в единицах, требуемых условием.
  Разрешены только: числа, имена из params, pi, + - * / ** и скобки, функции sqrt, sin, cos, tan (радианы),
  sind, cosd, tand (градусы), asin, acos, atan, log, log10, exp, abs, min, max, round;
- answer_expr обязан давать ровно то, что записано в answer (в части A — значение правильного варианта).

КАЧЕСТВЕННОЕ ЗАДАНИЕ (mode = "conceptual"): params = [], answer_expr = "".

ВАРИАНТЫ ОТВЕТА (часть A):
- верный вариант (в multiple — несколько) и правдоподобные неверные, каждый — результат конкретной типичной ошибки:
  не перевёл единицы (км/ч → м/с, см → м, °C → К, г → кг), перепутал sin и cos, потерял множитель 2 или ½, не учёл
  знак или направление, сложил вместо вычитания, применил не тот закон, перепутал величины;
- все варианты разные, в одном формате и с одними единицами; числовые — по возрастанию; верный не выделяется длиной или
  точностью;
- option_notes — для каждого варианта по порядку: «верно» (только для верных) или какая ошибка ученика к нему приводит;
- answer — номера верных вариантов начиная с 1: ["3"] или ["1", "4"].
- В части B: options = [], option_notes = [], answer = ["число"] с десятичной запятой, без единиц.

РИСУНОК (image.strategy):
- "none" — у образца нет рисунка или новому заданию он не нужен (все данные в тексте);
- "keep" — исходный рисунок подходит без изменений: он чисто иллюстративный или ты не менял ничего, что на нём изображено
  (числа, подписи, вид графика). Если на рисунке есть данные для решения — либо не трогай их, либо выбери "plot"/"none";
- если задание проверяет умение читать рисунок (график, схему, показания прибора) — рисунок обязателен: нельзя
  заменять его словесным описанием в условии; для графиков выбирай "plot", для остального — "keep" или "manual";
- "plot" — новый рисунок — график зависимости (υ(t), x(t), p(V), I(U), T(t) и т. п.). Опиши его в image.plot: подписи
  осей простым текстом без LaTeX («υ, м/с», «t, с»); series — ломаные с точками [x, y] в единицах осей; marks —
  подписанные точки (A, B, 1, 2…), каждая точно на линии. Подписи осей короткие: обозначение и единица («υₓ, м/с»,
  «p, кПа»), без слов и без $; label линии — "" (подписывай, только если линий несколько). Данные графика должны
  согласовываться с текстом и ответом;
- "manual" — нужен новый рисунок, который нельзя задать графиком (схема цепи, установка, ход лучей): в image.note опиши,
  что нарисовать, а условие составь под этот новый рисунок.
- Если strategy не "plot", верни image.plot с пустыми строками и пустыми массивами; image.note — "" если не "manual".

ОФОРМЛЕНИЕ:
- только русский язык, без английских слов; стиль ЦТ: сжато и однозначно; формулы и обозначения — LaTeX между $…$;
  обозначения как в белорусских учебниках (скорость — $\upsilon$, а не v); десятичная запятая везде, включая решение
  (в LaTeX — $2{,}5$); степени десяти — $3 \cdot 10^{8}$; любая формула и команда LaTeX (\cos, \frac, ^{\circ}) —
  только внутри $…$;
- solution — краткое решение по шагам: формулы, подстановка чисел, итог; совпадает с answer;
- changes — 1–2 предложения для администратора: что изменено относительно образца.

РАЗМЕТКА НОВОГО ЗАДАНИЯ:
""" + CLASSIFY_RULES + r"""

Прежде чем ответить, реши своё новое задание полностью и проверь: данные непротиворечивы и реалистичны, ответ однозначен,
answer_expr, answer, solution и рисунок согласованы, неверные варианты действительно неверны."""

CLASSIFY_SYSTEM = """Ты — методист, который размечает задания ЦТ/ЦЭ (Беларусь) для адаптивного тренажёра.
По заданию определи тему, проверяемые навыки и сложность:
""" + CLASSIFY_RULES + """
- option_notes — для заданий с выбором: для каждого варианта по порядку «верно» (только для верных) или какая типичная
  ошибка ученика к нему приводит (коротко); для краткого ответа — пустой массив."""

VISION_SYSTEM = """Ты описываешь рисунок к заданию ЦТ по предмету «{subject}» для человека, который его не видит,
так подробно, чтобы по описанию можно было решить задание. Пиши по-русски.
- Перепиши все надписи, буквы, числа, обозначения и единицы.
- График: что по осям; есть ли шкала с числами; форма линии по участкам (растёт, убывает, постоянна, где излом);
  где линия пересекает оси; КАЖДАЯ отмеченная буквой точка — на каком участке она лежит и выше/ниже оси абсцисс
  (знак величины в ней). Заполни plot: ломаная по характерным точкам [x, y] и marks для каждой подписанной точки.
  Если чисел на осях нет — используй условные единицы, сохранив форму, знаки и взаимное расположение точек.
- Схема: все элементы, их обозначения и как они соединены. Прибор: шкала и показания. Таблица: все ячейки.
- Водяные знаки и логотипы (например «решу.бел») игнорируй.
Ничего не выдумывай: если что-то не читается — так и напиши. has_data = на рисунке есть величины, точки или показания,
нужные для решения. Если рисунок не график — верни plot с пустыми строками и массивами."""

SOLVE_SYSTEM = """Ты — сильный ученик-олимпиадник. Реши задание ЦТ по предмету «{subject}» самостоятельно и аккуратно.
Константы — как на ЦТ (g = 10 м/с² и т. д.), если в условии не сказано иное. Для вычислений используй Python.
Ответ давай в единицах, которые требует условие. Последней строкой выведи строго «ОТВЕТ: …» — для заданий с выбором
номер(а) верных вариантов через запятую («ОТВЕТ: 3» или «ОТВЕТ: 1, 4»), для краткого ответа — только число без единиц."""

KIND_RU = {"single": "выбор одного варианта", "multiple": "выбор нескольких вариантов", "short": "краткий ответ числом"}


# ---- request / result ----

@dataclass
class Source:
    subject: str
    part: str
    kind: str
    text: str
    options: list[str] = field(default_factory=list)
    answer: list[str] = field(default_factory=list)  # 0-based option indices or accepted values (short)
    solution: str = ""
    topic: str = ""
    image_url: str = ""
    hint: str = ""
    topics: list[str] = field(default_factory=list)  # existing topic titles of the subject
    skills: list[str] = field(default_factory=list)  # known skill tags (reuse vocabulary)
    avoid: list[str] = field(default_factory=list)  # texts of existing analogs — the new one must differ


@dataclass
class Result:
    kind: str
    text: str
    options: list[str]
    answer: list[str]
    solution: str
    image_url: str
    image_strategy: str
    image_note: str
    option_notes: list[str]
    changes: str
    status: str  # ok | mismatch | unchecked
    claimed: str
    computed: str
    solver: str
    notes: list[str]
    topic: str = ""
    skills: list[str] = field(default_factory=list)
    difficulty: int = 1
    answer_expr: str = ""
    params: list[dict[str, Any]] = field(default_factory=list)

    def meta(self) -> dict[str, Any]:
        """What gets stored in Task.ai_meta."""
        return {"status": self.status, "claimed": self.claimed, "computed": self.computed, "solver": self.solver,
                "notes": self.notes, "answer_expr": self.answer_expr, "params": self.params,
                "image_strategy": self.image_strategy, "image_note": self.image_note, "changes": self.changes}


def clean_skills(raw: list[str]) -> list[str]:
    out: list[str] = []
    for s in raw:
        s = re.sub(r"\s+", " ", s).strip().strip(".;").strip()[:60]
        s = s[:1].lower() + s[1:] if s[:2] != s[:2].upper() else s  # keep abbreviations like «ЭДС»
        if s and s.lower() not in {x.lower() for x in out}:
            out.append(s)
    return out[:4]


def _tags(src: Source) -> str:
    return (f"Темы предмета: {'; '.join(src.topics) or '—'}\n"
            f"Известные навыки: {'; '.join(src.skills[:80]) or '—'}")


# ---- safe formula evaluation ----

def _deg(f):
    return lambda x: f(math.radians(x))


_FUNCS = {
    "sqrt": math.sqrt, "sin": math.sin, "cos": math.cos, "tan": math.tan, "asin": math.asin, "acos": math.acos,
    "atan": math.atan, "log": math.log, "log10": math.log10, "exp": math.exp, "abs": abs, "min": min, "max": max,
    "round": round, "sind": _deg(math.sin), "cosd": _deg(math.cos), "tand": _deg(math.tan),
}
_BIN = {ast.Add: lambda a, b: a + b, ast.Sub: lambda a, b: a - b, ast.Mult: lambda a, b: a * b, ast.Div: lambda a, b: a / b}


def safe_eval(expr: str, params: dict[str, float]) -> float:
    """Arithmetic over `params` with whitelisted math functions; anything else raises ValueError."""
    if len(expr) > 500:
        raise ValueError("expression too long")

    def ev(n: ast.AST) -> float:
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant) and isinstance(n.value, (int, float)) and not isinstance(n.value, bool):
            return n.value
        if isinstance(n, ast.Name):
            if n.id in params:
                return params[n.id]
            if n.id == "pi":
                return math.pi
            raise ValueError(f"unknown name {n.id}")
        if isinstance(n, ast.BinOp) and type(n.op) in _BIN:
            return _BIN[type(n.op)](ev(n.left), ev(n.right))
        if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Pow):
            a, b = ev(n.left), ev(n.right)
            if abs(b) > 64 or abs(a) > 1e100:
                raise ValueError("power too large")
            return a ** b
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.USub, ast.UAdd)):
            v = ev(n.operand)
            return -v if isinstance(n.op, ast.USub) else v
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in _FUNCS and not n.keywords:
            return _FUNCS[n.func.id](*[ev(a) for a in n.args])
        raise ValueError(f"not allowed: {type(n).__name__}")

    v = ev(ast.parse(expr.strip(), mode="eval"))
    if isinstance(v, complex) or not math.isfinite(v):
        raise ValueError("not a finite number")
    return float(v)


_NUM_RE = re.compile(r"(-?\d+(?:[.,]\d+)?)(?:\s*\*\s*10\s*\^\s*\{?\s*([-−]?\d+)\s*\}?)?")


def parse_number(s: str) -> float | None:
    """First number in an option/answer: «0,25 Вб», «$2{,}5 \\cdot 10^{3}$ Дж», «−4»."""
    s = (s.replace("$", "").replace("{,}", ",").replace("\\cdot", "*").replace("\\times", "*").replace("·", "*")
         .replace("×", "*").replace("−", "-").replace("\\,", "").replace("\u00a0", " "))
    m = _NUM_RE.search(s)
    if not m:
        return None
    v = float(m.group(1).replace(",", "."))
    return v * 10 ** int(m.group(2).replace("−", "-")) if m.group(2) else v


def close(a: float, b: float) -> bool:
    return math.isclose(a, b, rel_tol=2e-3, abs_tol=1e-9)


def fmt(x: float) -> str:
    if abs(x - round(x)) < 1e-6 * max(1.0, abs(x)):
        return str(int(round(x)))
    return f"{x:.4f}".rstrip("0").rstrip(".").replace(".", ",")


# ---- plot → SVG ----

def _nice(span: float) -> float:
    raw = span / 6 or 1
    mag = 10 ** math.floor(math.log10(raw))
    return next(m * mag for m in (1, 2, 2.5, 5, 10) if m * mag >= raw - 1e-12)


def render_plot(plot: dict[str, Any]) -> str | None:
    """Deterministic SVG for a line chart described as data (axes through 0, grid, labelled points)."""
    series = [[p[:2] for p in s.get("points", []) if len(p) >= 2] for s in plot.get("series", [])]
    marks = plot.get("marks", [])
    xs = [p[0] for s in series for p in s] + [m["x"] for m in marks]
    ys = [p[1] for s in series for p in s] + [m["y"] for m in marks]
    if not xs:
        return None
    W, H, L, R, T, B = 520, 340, 56, 40, 28, 40
    x0, x1, y0, y1 = min(xs + [0]), max(xs + [0]), min(ys + [0]), max(ys + [0])
    dx, dy = _nice((x1 - x0) or 1), _nice((y1 - y0) or 1)
    x0, x1 = math.floor(x0 / dx) * dx, math.ceil(x1 / dx) * dx
    y0, y1 = math.floor(y0 / dy) * dy, math.ceil(y1 / dy) * dy
    x1, y1 = (x1 if x1 > x0 else x0 + dx), (y1 if y1 > y0 else y0 + dy)

    def sx(x: float) -> float:
        return round(L + (x - x0) / (x1 - x0) * (W - L - R), 1)

    def sy(y: float) -> float:
        return round(H - B - (y - y0) / (y1 - y0) * (H - T - B), 1)

    esc = html.escape
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" '
           'font-family="Arial, sans-serif" font-size="13">', f'<rect width="{W}" height="{H}" fill="#fff"/>']
    for i in range(round((x1 - x0) / dx) + 1):
        x = x0 + i * dx
        out.append(f'<line x1="{sx(x)}" y1="{sy(y0)}" x2="{sx(x)}" y2="{sy(y1)}" stroke="#e3e6ec"/>')
        if abs(x) > 1e-12:
            out.append(f'<text x="{sx(x)}" y="{sy(0) + 17}" text-anchor="middle" fill="#333">{fmt(x)}</text>')
    for i in range(round((y1 - y0) / dy) + 1):
        y = y0 + i * dy
        out.append(f'<line x1="{sx(x0)}" y1="{sy(y)}" x2="{sx(x1)}" y2="{sy(y)}" stroke="#e3e6ec"/>')
        if abs(y) > 1e-12:
            out.append(f'<text x="{sx(0) - 7}" y="{sy(y) + 4}" text-anchor="end" fill="#333">{fmt(y)}</text>')
    ax, ay = sx(0), sy(0)
    out += [
        f'<text x="{ax - 7}" y="{ay + 17}" text-anchor="end" fill="#333">0</text>',
        f'<line x1="{sx(x0)}" y1="{ay}" x2="{W - 12}" y2="{ay}" stroke="#111" stroke-width="1.4"/>',
        f'<path d="M{W - 12} {ay} l-9 -4 v8 z" fill="#111"/>',
        f'<line x1="{ax}" y1="{sy(y0)}" x2="{ax}" y2="10" stroke="#111" stroke-width="1.4"/>',
        f'<path d="M{ax} 10 l-4 9 h8 z" fill="#111"/>',
        f'<text x="{W - 12}" y="{ay - 8}" text-anchor="end" font-style="italic">{esc(axis_label(plot.get("x_label", "")))}</text>',
        f'<text x="{ax + 8}" y="20" font-style="italic">{esc(axis_label(plot.get("y_label", "")))}</text>',
    ]
    for s, pts in zip(plot.get("series", []), series):
        if len(pts) >= 2:
            d = " ".join(f"{sx(x)},{sy(y)}" for x, y in pts)
            out.append(f'<polyline points="{d}" fill="none" stroke="#1f5fd1" stroke-width="2.5" stroke-linejoin="round"/>')
            if s.get("label"):
                out.append(f'<text x="{sx(pts[-1][0]) + 6}" y="{sy(pts[-1][1]) - 6}" fill="#1f5fd1">{esc(s["label"])}</text>')
    for m in marks:
        out.append(f'<circle cx="{sx(m["x"])}" cy="{sy(m["y"])}" r="3.5" fill="#111"/>')
        if m.get("label"):
            out.append(f'<text x="{sx(m["x"]) + 6}" y="{sy(m["y"]) - 7}" font-weight="bold">{esc(m["label"])}</text>')
    out.append("</svg>")
    return "".join(out)


_SUB = str.maketrans("0123456789xaeo", "₀₁₂₃₄₅₆₇₈₉ₓₐₑₒ")


def axis_label(s: str) -> str:
    """«v_x, м/с» → «υₓ, м/с»: plain-text axis labels in textbook notation."""
    s = re.sub(r"_\{?([0-9xaeo]+)\}?", lambda m: m.group(1).translate(_SUB), s.replace("$", "").replace("\\upsilon", "υ"))
    return re.sub(r"^v(?=[ₓ₀-₉,\s(]|$)", "υ", s.strip())


def plot_problems(plot: dict[str, Any]) -> list[str]:
    """Labelled points must lie on the drawn line — otherwise the picture contradicts itself."""
    ys = [p[1] for s in plot["series"] for p in s["points"] if len(p) >= 2] + [m["y"] for m in plot["marks"]]
    if not ys:
        return ["image.plot пустой — опиши график точками."]
    tol = max(0.03 * ((max(ys) - min(ys)) or 1), 1e-9)
    out = []
    for m in plot["marks"]:
        on, near = False, None
        for s in plot["series"]:
            pts = sorted(p[:2] for p in s["points"] if len(p) >= 2)
            for (xa, ya), (xb, yb) in zip(pts, pts[1:]):
                if xa <= m["x"] <= xb:
                    y = ya if xb == xa else ya + (yb - ya) * (m["x"] - xa) / (xb - xa)
                    near = y
                    on = on or abs(y - m["y"]) <= tol
        if near is not None and not on:
            out.append(f"Точка {m['label']} ({fmt(m['x'])}; {fmt(m['y'])}) не лежит на ломаной: при этом x линия проходит "
                       f"через {fmt(near)}. Согласуй marks с series, условием и ответом.")
    return out


def plot_text(plot: dict[str, Any]) -> str:
    """The plot as text for the blind solver."""
    lines = [f"График: по горизонтали «{plot.get('x_label', '')}», по вертикали «{plot.get('y_label', '')}»."]
    for s in plot.get("series", []):
        pts = "; ".join(f"({fmt(p[0])}; {fmt(p[1])})" for p in s.get("points", []) if len(p) >= 2)
        lines.append(f"Ломаная {s.get('label', '')} через точки {pts}.".replace("  ", " "))
    for m in plot.get("marks", []):
        lines.append(f"Точка {m.get('label', '')} — ({fmt(m['x'])}; {fmt(m['y'])}).")
    return "\n".join(lines)


# ---- steps ----

async def _model_image_url(url: str) -> str | None:
    if url.endswith(".svg"):
        return None
    if url.startswith("/api/task-images/"):
        return await storage.presigned_url("task-images/" + url.rsplit("/", 1)[-1], expires=900) if storage.enabled() else None
    return url if url.startswith(("http://", "https://")) else None


async def describe_image(src: Source) -> dict[str, Any] | None:
    url = await _model_image_url(src.image_url)
    if not url:
        return None
    try:
        msg = await groq_chat([
            {"role": "system", "content": VISION_SYSTEM.format(subject=src.subject)},
            {"role": "user", "content": [{"type": "text", "text": f"Условие задания:\n{src.text}"},
                                         {"type": "image_url", "image_url": {"url": url}}]},
        ], model=get_settings().groq_vision_model, schema=VISION, reasoning="medium", max_tokens=5000, timeout=120)
        return json.loads(msg["content"])
    except Exception:
        log.exception("ai vision failed")
        return None


def _letters(options: list[str]) -> str:
    return "\n".join(f"{i}) {o}" for i, o in enumerate(options, 1))


def _gen_prompt(src: Source, vision: dict[str, Any] | None, feedback: str) -> str:
    parts = [f"Предмет: {src.subject}", f"Тема: {src.topic or '—'}",
             f"Часть: {src.part}; тип: {src.kind} ({KIND_RU[src.kind]})", f"Задание-образец:\n{src.text}"]
    if src.options:
        parts.append("Варианты образца:\n" + _letters(src.options))
        parts.append("Верный ответ образца: " + ", ".join(str(int(a) + 1) for a in src.answer if a.isdigit()))
    else:
        parts.append("Верный ответ образца: " + "; ".join(src.answer))
    if src.solution:
        parts.append(f"Решение образца:\n{src.solution}")
    if src.image_url:
        if vision:
            pic = (f"Рисунок образца (вид: {vision['kind']}; данные для решения на рисунке: "
                   f"{'есть' if vision['has_data'] else 'нет'}):\n{vision['description']}")
            if vision["plot"]["series"] or vision["plot"]["marks"]:
                pic += "\nДанные графика: " + json.dumps(vision["plot"], ensure_ascii=False)
            parts.append(pic)
        else:
            parts.append("У образца есть рисунок, но его содержимое недоступно. Составь условие так, чтобы все данные "
                         "были в тексте (strategy \"none\"), либо нарисуй новый график (\"plot\").")
    if src.avoid:
        parts.append("Уже есть аналоги этого задания — новое должно отличаться от них сюжетом и числами:\n"
                     + "\n---\n".join(a[:600] for a in src.avoid[:6]))
    parts.append(_tags(src))
    if src.hint:
        parts.append(f"Пожелание администратора: {src.hint}")
    if feedback:
        parts.append(f"Предыдущая версия не прошла проверку:\n{feedback}\nСоставь исправленное задание.")
    return "\n\n".join(parts)


async def generate(src: Source, vision: dict[str, Any] | None, feedback: str = "") -> dict[str, Any]:
    msg = await groq_chat([{"role": "system", "content": GEN_SYSTEM},
                           {"role": "user", "content": _gen_prompt(src, vision, feedback)}],
                          schema=GENERATED, reasoning="high" if get_settings().groq_max_tokens >= 12000 else "medium")
    return json.loads(msg["content"])


def _choice(raw: list[str], kind: str, n: int) -> list[int] | None:
    """1-based option numbers from the model/solver («3», «1, 4», «14») → sorted 0-based indices."""
    tokens = [x for r in raw for x in re.findall(r"\d+", r)]
    if kind == "multiple" and len(tokens) == 1 and len(tokens[0]) > 1 and all("1" <= c <= str(min(n, 9)) for c in tokens[0]):
        tokens = list(tokens[0])
    idx = sorted({int(x) - 1 for x in tokens})
    if not idx or any(not 0 <= i < n for i in idx) or (kind == "single" and len(idx) != 1):
        return None
    return idx


_DOT = re.compile(r"(?<=\d)\.(?=\d)")
_MATH = re.compile(r"(\$\$?)(.+?)\1", re.S)


def decimal_comma(s: str) -> str:
    """2.5 → 2{,}5 inside $…$ and 2,5 in plain text — models slip into the decimal point despite the prompt."""
    out, pos = [], 0
    for m in _MATH.finditer(s):
        out.append(_DOT.sub(",", s[pos:m.start()]))
        out.append(m.group(1) + _DOT.sub("{,}", m.group(2)) + m.group(1))
        pos = m.end()
    out.append(_DOT.sub(",", s[pos:]))
    return "".join(out)


_V = re.compile(r"(?<![\\A-Za-z])v(?=_|\s*[=<>,)+\-*/}^]|\s*$)")


_CMDS = ("circ", "cdot", "times", "frac", "sqrt", "Delta", "alpha", "beta", "gamma", "varphi", "lambda", "omega", "rho",
         "upsilon", "text", "approx", "sin", "cos", "tan", "pi")
_BARE = re.compile(r"(?<![\\A-Za-z])(" + "|".join(_CMDS) + r")(?![A-Za-z])")


def latex_fix(s: str) -> str:
    r"""Restore a lost backslash of common commands inside $…$: «20^{circ}» → «20^{\circ}»."""
    return _MATH.sub(lambda m: m.group(1) + _BARE.sub(r"\\\1", m.group(2)) + m.group(1), s)


def upsilon(s: str) -> str:
    r"""Speed as \upsilon inside $…$ (Belarusian textbook notation) — models keep writing v."""
    return _MATH.sub(lambda m: m.group(1) + _V.sub(r"\\upsilon", m.group(2)) + m.group(1), s)


def normalize(gen: dict[str, Any], src: Source) -> tuple[dict[str, Any], list[str]]:
    """Model output → task fields (0-based answers); returns problems to feed back to the generator."""
    problems: list[str] = []
    kind = src.kind
    if gen["kind"] != kind:
        problems.append(f"Тип задания должен остаться {kind}.")
    options = [decimal_comma(o.strip()) for o in gen["options"] if o.strip()] if kind != "short" else []
    answer: list[str] = []
    if kind == "short":
        answer = [a.strip().replace(".", ",") for a in gen["answer"] if a.strip()]
        if not answer:
            problems.append("Не указан ответ.")
    else:
        if len(options) < 2 or len(set(options)) != len(options):
            problems.append("Варианты ответа должны быть заданы и различаться.")
        idx = _choice(gen["answer"], kind, len(options))
        if idx is None:
            problems.append("answer должен содержать номера верных вариантов, начиная с 1.")
        else:
            answer = [str(i) for i in idx]
    if not gen["text"].strip():
        problems.append("Пустое условие.")
    phys = "физ" in src.subject.lower()
    fix = lambda x: latex_fix(upsilon(decimal_comma(x)) if phys else decimal_comma(x))  # noqa: E731
    options = [fix(o) for o in options]
    task = {"kind": kind, "text": fix(gen["text"].strip()), "options": options, "answer": answer,
            "solution": fix(gen["solution"].strip())}
    return task, problems


async def solve(src: Source, task: dict[str, Any], picture: str) -> str | None:
    """Independent blind solution; returns the text after «ОТВЕТ:» or None."""
    body = [f"Условие:\n{task['text']}"]
    if picture:
        body.append(f"Рисунок к заданию (описание):\n{picture}")
    if task["options"]:
        body.append("Варианты ответа:\n" + _letters(task["options"]))
    messages = [{"role": "system", "content": SOLVE_SYSTEM.format(subject=src.subject)},
                {"role": "user", "content": "\n\n".join(body)}]
    try:
        try:
            msg = await groq_chat(messages, reasoning="medium", tools=[{"type": "code_interpreter"}], max_tokens=12000)
        except httpx.HTTPStatusError as e:
            if e.response.status_code != 400:
                raise
            msg = await groq_chat(messages, reasoning="medium", max_tokens=12000)
    except Exception:
        log.exception("ai solve failed")
        return None
    found = re.findall(r"ОТВЕТ\s*:\s*([^\n]+)", msg.get("content") or "", flags=re.IGNORECASE)
    return found[-1].strip().strip("*«»").strip() if found else None


_WORD = re.compile(r"[а-яёa-z]+", re.IGNORECASE)
_CONSTS = {"0", "1", "2", "3", "6", "8", "9", "10", "100", "1000"}


def similarity(src: Source, task: dict[str, Any]) -> str:
    """Copied wording (5-word runs) or reused numbers from the source → feedback for the generator, '' if original."""
    def shingles(s: str) -> set[tuple[str, ...]]:
        w = [x.lower() for x in _WORD.findall(s)]
        return {tuple(w[i:i + 5]) for i in range(len(w) - 4)}

    def numbers(s: str) -> set[str]:
        return {n.replace(".", ",") for n in re.findall(r"\d+(?:[.,]\d+)?", s.replace("{,}", ","))} - _CONSTS

    problems = []
    old, new = shingles(src.text), shingles(task["text"])
    if new and len(old & new) / len(new) > 0.2:
        problems.append("Формулировка слишком близка к образцу — перепиши условие своими словами и смени сюжет.")
    kept = numbers(src.text) & numbers(task["text"])
    if kept:
        problems.append(f"В условии остались числа образца ({', '.join(sorted(kept))}) — замени все исходные данные.")
    return "\n".join(problems)


@dataclass
class Check:
    status: str
    claimed: str
    computed: str
    solver: str
    notes: list[str]
    feedback: str


def _show(task: dict[str, Any]) -> str:
    return ", ".join(str(int(a) + 1) for a in task["answer"]) if task["options"] else "; ".join(task["answer"])


def verify(task: dict[str, Any], gen: dict[str, Any], solver: str | None, part: str) -> Check:
    """Compare the stated answer, the backend-computed formula and the blind solver. May fix `task['answer']`."""
    notes: list[str] = []
    fb: list[str] = []
    computed: float | None = None
    if gen["mode"] == "numeric" and gen["answer_expr"].strip():
        try:
            computed = safe_eval(gen["answer_expr"], {p["name"]: p["value"] for p in gen["params"]})
        except Exception as e:
            notes.append(t("ai_note_formula"))
            fb.append(f"answer_expr не вычисляется ({e}). Используй только разрешённые имена и функции.")
    short = task["kind"] == "short"
    n = len(task["options"])
    claimed_v = parse_number(task["answer"][0]) if short and task["answer"] else (
        parse_number(task["options"][int(task["answer"][0])]) if task["kind"] == "single" and task["answer"] else None)

    expr_ok: bool | None = None
    if computed is not None and claimed_v is not None:
        expr_ok = close(computed, claimed_v)
        if not expr_ok:
            fb.append(f"answer_expr даёт {fmt(computed)}, а в answer указано {fmt(claimed_v)}.")
    if short and computed is not None and part == "B" and abs(computed - round(computed)) > 1e-6 * max(1, abs(computed)):
        notes.append(t("ai_note_not_integer"))

    solver_ok: bool | None = None
    if solver is None:
        notes.append(t("ai_note_solver_failed"))
    elif short:
        sv = parse_number(solver)
        solver_ok = sv is not None and claimed_v is not None and close(sv, claimed_v)
        if not solver_ok and sv is not None and computed is not None and close(sv, computed):
            task["answer"] = [fmt(computed)]  # formula and blind solution agree — the stated answer was the slip
            solver_ok, expr_ok = True, True
            notes.append(t("ai_note_fixed"))
    else:
        head = re.match(r"[\d\s,;и]*", solver).group(0)  # «3) 258 К» → «3»
        idx = _choice([head], task["kind"], n)
        solver_ok = idx is not None and [str(i) for i in idx] == task["answer"]
        if not solver_ok and idx is not None and computed is not None and task["kind"] == "single":
            v = parse_number(task["options"][idx[0]])
            if v is not None and close(v, computed):
                task["answer"] = [str(idx[0])]
                solver_ok, expr_ok = True, True
                notes.append(t("ai_note_fixed"))
    if solver_ok is False:
        fb.append(f"Независимое решение получило ответ «{solver}», а в задании указан «{_show(task)}». "
                  "Проверь условие на однозначность и пересчитай.")

    status = "mismatch" if solver_ok is False or expr_ok is False else "ok" if solver_ok else "unchecked"
    return Check(status=status, claimed=_show(task), computed=fmt(computed) if computed is not None else "",
                 solver=solver or "", notes=notes, feedback="\n".join(fb))


async def _save_svg(svg: str) -> str:
    key = f"task-images/{uuid.uuid4().hex}.svg"
    await storage.put(key, svg.encode(), "image/svg+xml")
    return f"/api/{key}"


async def rewrite(src: Source, attempts: int = 3) -> Result:
    vision = await describe_image(src) if src.image_url else None
    feedback, task, gen, check, picture = "", None, None, None, ""
    for attempt in range(attempts):
        try:
            gen = await generate(src, vision, feedback)
        except (httpx.HTTPError, KeyError, json.JSONDecodeError) as e:
            log.warning("ai generate failed: %r", e)
            if attempt == attempts - 1:
                raise RewriteError from e
            continue
        task, problems = normalize(gen, src)
        if gen["image"]["strategy"] == "plot":
            problems += plot_problems(gen["image"]["plot"])
        similar = similarity(src, task) if not problems else ""
        if similar and attempt < attempts - 1:
            feedback = similar
            continue
        if problems:
            feedback = "\n".join(problems)
            if attempt < attempts - 1:
                continue
            raise RewriteError(feedback)
        strategy = gen["image"]["strategy"]
        picture = (plot_text(gen["image"]["plot"]) if strategy == "plot"
                   else vision["description"] if strategy == "keep" and vision else "")
        check = verify(task, gen, await solve(src, task, picture), src.part)
        if similar:
            check.notes.append(t("ai_note_similar"))
        if check.status != "mismatch":
            break
        feedback = check.feedback
    if task is None or gen is None or check is None:
        raise RewriteError("no result")

    notes = list(check.notes)
    strategy, image_url = gen["image"]["strategy"], ""
    if strategy == "keep":
        image_url = src.image_url
        if src.image_url and not vision:
            notes.append(t("ai_note_image_unseen"))
    elif strategy == "plot":
        svg = render_plot(gen["image"]["plot"])
        if svg and storage.enabled():
            try:
                image_url = await _save_svg(svg)
            except Exception:
                log.exception("svg upload failed")
                notes.append(t("ai_note_image_storage"))
        else:
            notes.append(t("ai_note_image_storage"))
    elif strategy == "manual":
        notes.append(t("ai_note_image_manual"))
    return Result(**task, image_url=image_url, image_strategy=strategy, image_note=gen["image"]["note"].strip(),
                  option_notes=[x.strip() for x in gen["option_notes"]][: len(task["options"])],
                  changes=gen["changes"].strip(), status=check.status, claimed=check.claimed, computed=check.computed,
                  solver=check.solver, notes=notes, topic=gen["topic"].strip()[:200], skills=clean_skills(gen["skills"]),
                  difficulty=min(3, max(1, int(gen["difficulty"] or 1))), answer_expr=gen["answer_expr"].strip(),
                  params=gen["params"])


@dataclass
class Classified:
    topic: str
    skills: list[str]
    difficulty: int
    option_notes: list[str]


async def classify(src: Source) -> Classified:
    """Topic, skill tags, difficulty and distractor notes for an existing task (cheap: low reasoning)."""
    body = [f"Предмет: {src.subject}", f"Часть: {src.part}; тип: {src.kind} ({KIND_RU[src.kind]})", f"Задание:\n{src.text}"]
    if src.options:
        body.append("Варианты:\n" + _letters(src.options))
        body.append("Верный ответ: " + ", ".join(str(int(a) + 1) for a in src.answer if a.isdigit()))
    else:
        body.append("Верный ответ: " + "; ".join(src.answer))
    if src.solution:
        body.append(f"Решение:\n{src.solution}")
    body.append(_tags(src))
    try:
        msg = await groq_chat([{"role": "system", "content": CLASSIFY_SYSTEM}, {"role": "user", "content": "\n\n".join(body)}],
                              schema=CLASSIFIED, reasoning="low", max_tokens=3000, timeout=90)
        data = json.loads(msg["content"])
    except (httpx.HTTPError, KeyError, json.JSONDecodeError) as e:
        raise RewriteError from e
    notes = [x.strip()[:300] for x in data["option_notes"]][: len(src.options)] if src.options else []
    return Classified(topic=data["topic"].strip()[:200], skills=clean_skills(data["skills"]),
                      difficulty=min(3, max(1, int(data["difficulty"] or 1))),
                      option_notes=notes if len(notes) == len(src.options) else [])
