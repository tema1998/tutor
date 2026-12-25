"""Tasks from a screenshot, photo or PDF (admin import), on Groq.

1. pages    — the upload is kept on local disk and read page by page (one request per page, so the admin sees
   progress); a PDF page is rendered with pypdfium2 (plus its text layer and drawing-object boxes) and a dense one is
   split into two bands between paragraphs — the vision model's output per request is small on low Groq tiers;
2. extract  — the vision model reads each band (a cut-off answer → the band is halved and read again): every task
   with its LaTeX text, options, the answer and the solution when the source has them, and boxes of its figures;
   a task cut by a band or page break is glued back together;
3. figures  — boxes are snapped to the PDF's drawing objects, cropped, stacked into one picture and uploaded;
4. complete — (per task, a separate request) the reasoning model solves the task, writes a solution if there is none,
   picks topic/skills/difficulty; a missing answer is taken from it and checked by the blind solver, a given one is
   compared with its own.
"""
import base64
import io
import json
import logging
import re
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx
from fastapi.concurrency import run_in_threadpool
from PIL import Image, ImageOps

from . import storage
from .ai import groq_chat
from .ai_tasks import (
    _STR, CLASSIFY_RULES, RewriteError, Source, _choice, _letters, _obj, _tags, clean_skills, close, decimal_comma,
    fmt, latex_fix, parse_number, solve, upsilon,
)
from .config import get_settings
from .i18n import t

log = logging.getLogger(__name__)

MAX_PAGES = 30
RENDER_WIDTH = 1500  # px of a rendered PDF page (crops are cut from it)
CHUNK_CHARS = 1500  # a PDF page with a longer text layer is read in two bands
MODEL_SIDE = 1600  # longest side of the picture sent to the vision model


class ParseError(Exception):
    """A problem with the file itself; the message is an i18n key."""


_KIND = {"type": "string", "enum": ["single", "multiple", "short"]}
_ARR = {"type": "array", "items": _STR}
EXTRACTED = _obj({"tasks": {"type": "array", "items": _obj({
    "continues_previous": {"type": "boolean"},
    "label": _STR,
    "source": _STR,
    "kind": _KIND,
    "text": _STR,
    "options": _ARR,
    "answer": _ARR,
    "solution": _STR,
    "figures": {"type": "array", "items": _obj({"box": {"type": "array", "items": {"type": "number"}}, "id": _STR, "description": _STR})},
})}})
COMPLETED = _obj({"kind": _KIND, "answer": _ARR, "solution": _STR, "topic": _STR, "skills": _ARR,
                  "difficulty": {"type": "integer"}, "option_notes": _ARR})

EXTRACT_SYSTEM = r"""Ты переносишь задания по предмету «{subject}» со скриншота, фотографии или страницы PDF в базу заданий
ЦТ/ЦЭ (Беларусь). Пиши по-русски. Найди на изображении все задания (одно или несколько) и для каждого верни:
- continues_previous — true, только если вверху изображения продолжение задания, начатого раньше (без своего номера
  и начала условия): перенеси в этот элемент только продолжение (конец условия, варианты, решение, ответ);
- label — номер задания, как напечатан («17», «A5»), или "";
- source — источник и номер задания в нём, если указаны («РЕШУ ЦТ № 3224»), иначе "";
- text — условие дословно, без номера задания и без «Решение»/«Ответ»; примечание к условию — в конце условия.
  Все формулы, величины, индексы, степени и единицы рядом с числами — LaTeX внутри $…$: «$m = 1{,}2$ кг», «$\Delta F$»,
  «$\upsilon_x$», «$A_{12} > 0$». Десятичная запятая (в LaTeX — $1{,}2$), скорость — $\upsilon$. Абзацы — через \n;
- options — варианты ответа без номеров «1)», каждый — отдельный элемент массива, формулы в $…$; [] если вариантов нет;
- kind — single (один верный вариант), multiple (несколько верных: «укажите номера всех…», в ответе несколько цифр,
  например «14»), short (вариантов нет, ответ — число);
- answer — ответ, только если он напечатан на изображении («Ответ: 48», «Правильный ответ указан под номером 3»):
  для заданий с вариантами — номера верных вариантов, каждый отдельным элементом (["1", "4"]); для краткого ответа —
  число, как напечатано, без единиц. Если ответа нет — [], сам не решай;
- solution — решение, только если оно напечатано на изображении: дословно, формулы — LaTeX в $…$, без строк «Ответ…»
  и «Правильный ответ указан…»; иначе "";
- figures — рисунки, графики, схемы, фотографии и таблицы, которые относятся к условию (не к решению):
  если на изображении есть красные и синие рамки с метками Р1, Р2… — это уже найденные области: для рисунка верни
  id ("1", "2"…), а box оставь пустым. Выбирай только рамки с картинкой (график, схема, таблица, фото);
  рамка с обычным текстом условия — НЕ рисунок;
  иначе box — [x0, y0, x1, y1]: прямоугольник рисунка целиком со всеми подписями, но без соседнего текста условия,
  в пикселях изображения (0, 0 — левый верхний угол; размеры — в пользовательском сообщении);
  description — подробное описание для того, кто рисунка не видит: все надписи, буквы, числа, шкалы и показания
  приборов, оси и форма графика, количество клеток, элементы схемы и их соединение, все ячейки таблицы — так, чтобы
  по описанию можно было решить задание.
Ничего не выдумывай и не исправляй смысл: переноси только то, что видно. Колонтитулы, номера страниц, водяные знаки
(«решу.бел»), заголовки вариантов игнорируй. Если на изображении нет заданий — tasks = []."""

NO_SOLUTIONS = "\nРешения не переноси: solution всегда \"\"."

COMPLETE_SYSTEM = r"""Ты — опытный преподаватель и методист ЦТ/ЦЭ (Беларусь) по предмету «{subject}». Тебе дают задание,
перенесённое из сборника: условие, варианты, описание рисунка; иногда ответ и решение из источника.
1. Реши задание сам, аккуратно и по шагам. Константы — как на ЦТ (g = 10 м/с² и т. д.), если в условии не сказано иное.
2. answer — ТВОЙ ответ. Для заданий с выбором — номера верных вариантов начиная с 1 (["3"] или ["1", "4"]); для краткого
   ответа — одно число с десятичной запятой без единиц, в тех единицах, которых требует условие. Ответ из источника не
   переписывай вслепую: если по твоему решению он неверен — дай свой.
3. kind — single, multiple (верных вариантов несколько) или short (вариантов нет).
4. solution — если решение из источника дано, верни "" (оставим его). Если нет — краткое решение по шагам: законы и
   формулы, подстановка чисел, итог; оно должно приводить к твоему ответу.
5. Разметка:
""" + CLASSIFY_RULES + r"""
- option_notes — для заданий с выбором: для каждого варианта по порядку «верно» (только для верных) или какая типичная
  ошибка ученика к нему приводит (коротко); для краткого ответа — [].
Оформление: только русский язык; формулы и обозначения — LaTeX внутри $…$; скорость — $\upsilon$; десятичная запятая
(в LaTeX — $2{,}5$); степени десяти — $3 \cdot 10^{8}$."""


# ---- files and pages ----

_TMP = Path(tempfile.gettempdir()) / "skillio-parse"
_TTL = 6 * 3600


def save_file(data: bytes) -> tuple[str, int]:
    """Validate an upload and keep it on local disk for the page-by-page requests; returns (file id, page count)."""
    pages = page_count(data)
    _TMP.mkdir(parents=True, exist_ok=True)
    for old in _TMP.iterdir():
        if old.stat().st_mtime < time.time() - _TTL:
            old.unlink(missing_ok=True)
    fid = uuid.uuid4().hex
    (_TMP / fid).write_bytes(data)
    return fid, pages


def read_file(fid: str) -> bytes:
    if not re.fullmatch(r"[a-f0-9]{32}", fid) or not (_TMP / fid).exists():
        raise ParseError("parse_file_expired")
    return (_TMP / fid).read_bytes()


def page_count(data: bytes) -> int:
    if data[:5] != b"%PDF-":
        _image(data)
        return 1
    import pypdfium2 as pdfium

    try:
        n = len(pdfium.PdfDocument(data))
    except Exception:
        raise ParseError("parse_bad_file")
    if not n:
        raise ParseError("parse_bad_file")
    if n > MAX_PAGES:
        raise ParseError("parse_too_many_pages")
    return n


def _image(data: bytes) -> Image.Image:
    try:
        return ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    except Exception:
        raise ParseError("parse_bad_file")


Box = tuple[float, float, float, float]


@dataclass
class Page:
    """A page or a horizontal band of it: what one vision request sees."""
    image: Image.Image
    text: str = ""  # PDF text layer of this band
    texts: list[Box] = field(default_factory=list)  # PDF text objects, px of `image`
    draws: list[Box] = field(default_factory=list)  # PDF path/image objects, px of `image`
    clusters: list[Box] = field(default_factory=list)  # figure candidates shown as Р1, Р2… on the model image

    def split(self, y0: int, y1: int, text: str = "") -> "Page":
        texts = [(a, max(b, y0) - y0, c, min(d, y1) - y0) for a, b, c, d in self.texts if d > y0 and b < y1]
        draws = [(a, max(b, y0) - y0, c, min(d, y1) - y0) for a, b, c, d in self.draws if d > y0 and b < y1]
        img = self.image.crop((0, y0, self.image.width, y1))
        clusters = _clusters(draws, texts) if draws else _raster_clusters(img)
        return Page(img, text, texts, draws, clusters)


def _overlap(a: Box, b: Box, gap: float = 0) -> bool:
    return not (a[2] + gap < b[0] or b[2] + gap < a[0] or a[3] + gap < b[1] or b[3] + gap < a[1])


def _clusters(draws: list[Box], texts: list[Box]) -> list[Box]:
    """Drawing-object clusters big enough to be figures, each grown over the objects touching it (labels/numbers)."""
    gap, area = 12.0, 300.0
    clusters: list[Box] = []
    for b in sorted(draws, key=lambda b: (b[2] - b[0]) * (b[3] - b[1]), reverse=True):
        if (b[2] - b[0]) * (b[3] - b[1]) < area:
            continue
        merged = [i for i, c in enumerate(clusters) if _overlap(c, b, gap)]
        nb = (min([b[0]] + [clusters[i][0] for i in merged]), min([b[1]] + [clusters[i][1] for i in merged]),
              max([b[2]] + [clusters[i][2] for i in merged]), max([b[3]] + [clusters[i][3] for i in merged]))
        for i in sorted(merged, reverse=True):
            clusters.pop(i)
        clusters.append(nb)
    out = []
    for c in clusters:
        grown = c
        for _ in range(2):  # labels sit right next to the figure; labels' labels touch the labels
            near = [b for b in draws + texts if _overlap(grown, b, 8)]
            if not near:
                break
            grown = (min([grown[0]] + [b[0] for b in near]), min([grown[1]] + [b[1] for b in near]),
                     max([grown[2]] + [b[2] for b in near]), max([grown[3]] + [b[3] for b in near]))
        if (grown[2] - grown[0] >= 24 and grown[3] - grown[1] >= 24
                and (grown[2] - grown[0]) * (grown[3] - grown[1]) >= area):
            out.append(grown)
    return sorted(out, key=lambda c: (c[1], c[0]))


def _merge_boxes(boxes: list[Box], gx: float, gy: float) -> list[Box]:
    out: list[Box] = []
    for b in sorted(boxes, key=lambda b: (b[2] - b[0]) * (b[3] - b[1]), reverse=True):
        merged = [i for i, c in enumerate(out)
                  if not (c[2] + gx < b[0] or b[2] + gx < c[0] or c[3] + gy < b[1] or b[3] + gy < c[1])]
        nb = (min([b[0]] + [out[i][0] for i in merged]), min([b[1]] + [out[i][1] for i in merged]),
              max([b[2]] + [out[i][2] for i in merged]), max([b[3]] + [out[i][3] for i in merged]))
        for i in sorted(merged, reverse=True):
            out.pop(i)
        out.append(nb)
    return out


def _raster_clusters(img: Image.Image) -> list[Box]:
    """Figure candidates on a raster page: dark/colored pixels → connected runs → merged boxes; dense, big ones win.
    Text stays many thin line-boxes (filtered by height/density), a figure is one large dense blob."""
    k = min(1.0, 700 / img.width)
    small = img.resize((max(1, int(img.width * k)), max(1, int(img.height * k)))) if k < 1 else img
    W, H = small.size
    if W * H > 700 * 2000:
        return []
    px = small.load()
    rows: list[list[list[int]]] = []  # x-runs of "ink" per row
    for y in range(H):
        runs, x0 = [], -1
        for x in range(W):
            r, g, b = px[x, y][:3]
            if min(r, g, b) < 190 or max(r, g, b) - min(r, g, b) > 45:
                x0 = x if x0 < 0 else x0
            elif x0 >= 0:
                runs.append([x0, x])
                x0 = -1
        if x0 >= 0:
            runs.append([x0, W])
        rows.append(runs)
    # connected components: runs of adjacent rows that overlap → same component
    parent: list[int] = []
    ids: list[list[int]] = []  # component id per run
    bounds: list[list[float]] = []  # x0, y0, x1, y1 per component

    def root(a: int) -> int:
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for y, runs in enumerate(rows):
        ids.append([])
        for x0, x1 in runs:
            cid = len(parent)
            parent.append(cid)
            bounds.append([x0, y, x1, y + 1])
            ids[-1].append(cid)
            if y:
                for p, (px0, px1) in enumerate(rows[y - 1]):
                    if px0 <= x1 + 1 and x0 - 1 <= px1:
                        ra, rb = root(cid), root(ids[y - 1][p])
                        if ra != rb:
                            parent[ra] = rb
                            b = bounds[rb]
                            b[0], b[1] = min(b[0], bounds[cid][0]), min(b[1], bounds[cid][1])
                            b[2], b[3] = max(b[2], bounds[cid][2]), max(b[3], bounds[cid][3])
    seen = {root(ids[y][i]) for y in range(H) for i in range(len(rows[y]))}
    boxes = [tuple(bounds[c]) for c in seen]
    gx, gy = max(6.0, 0.016 * W), max(3.0, 0.007 * H)
    for _ in range(3):
        merged = _merge_boxes(boxes, gx, gy)
        if merged == boxes:
            break
        boxes = merged
    ink = [row[:] for row in rows]

    def density(b: Box) -> float:
        area = 0
        for y in range(int(b[1]), min(int(b[3]), H)):
            area += sum(min(b[2], r[1]) - max(b[0], r[0]) for r in ink[y] if r[1] > b[0] and r[0] < b[2])
        return area / max(1.0, (b[2] - b[0]) * (b[3] - b[1]))

    out = []
    for b in boxes:
        w, h = b[2] - b[0], b[3] - b[1]
        if w * h >= 0.6 * W * H or w < 40 or h < 22 or w > 0.55 * W:
            continue  # tiny, whole-page, or wider than a figure: a text column is not a figure
        if density(b) >= 0.28:
            out.append((b[0] / k, b[1] / k, b[2] / k, b[3] / k))
    return sorted(out, key=lambda c: (c[1], c[0]))


def white_cut(img: Image.Image, lo: float = 0.35, hi: float = 0.65) -> int:
    """A y between paragraphs near the middle (a run of white rows); the middle itself if there is none."""
    gray = img.convert("L")
    W, H = gray.size
    mid = H // 2

    def white(y: int) -> bool:
        return all(gray.crop((0, y + k, W, y + k + 1)).getextrema()[0] > 235 for k in range(-3, 4))

    for d in range(int(H * (hi - lo) / 2)):
        for y in (mid - d, mid + d):
            if white(y):
                return y
    return mid


def _clean(s: str) -> str:
    return re.sub(r"\ufffe\s*", "", s).replace("\r\n", "\n")[:6000]


def load_page(data: bytes, n: int) -> list[Page]:
    """Page `n` (0-based) as bands for the vision model: a dense PDF page is split in two between paragraphs."""
    if data[:5] != b"%PDF-":
        img = _image(data)
        return [Page(img, clusters=_raster_clusters(img))]
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(data)
    if not 0 <= n < len(doc):
        raise ParseError("parse_bad_file")
    page = doc[n]
    w, h = page.get_size()
    scale = min(4.0, max(1.0, RENDER_WIDTH / w))
    img = page.render(scale=scale).to_pil().convert("RGB")
    texts, draws = [], []
    for o in page.get_objects(max_depth=0):
        left, bottom, right, top = o.get_bounds()
        if (right - left) * (top - bottom) < 0.8 * w * h:
            (texts if o.type == 1 else draws).append((left * scale, (h - top) * scale, right * scale, (h - bottom) * scale))
    tp = page.get_textpage()
    full = Page(img, "", texts, draws)
    cuts = [0, img.height]
    if len(tp.get_text_range()) > CHUNK_CHARS:
        cuts.insert(1, white_cut(img))
    return [full.split(a, b, _clean(tp.get_text_bounded(0, h - b / scale, w, h - a / scale)))
            for a, b in zip(cuts, cuts[1:])]


def _model_image(img: Image.Image) -> Image.Image:
    img = img.copy()
    img.thumbnail((MODEL_SIDE, MODEL_SIDE))
    return img


def _labeled(model: Image.Image, page: Page) -> Image.Image:
    """The model image with numbered boxes over the figure candidates; labels sit outside so they cover nothing."""
    if not page.clusters:
        return model
    from PIL import ImageDraw, ImageFont

    img = model.copy()
    d = ImageDraw.Draw(img)
    kx = model.width / page.image.width
    size = max(20, int(26 * kx))
    try:
        font = ImageFont.truetype("arialbd.ttf", size)
    except OSError:
        font = ImageFont.load_default(size=size)
    for i, (x0, y0, x1, y1) in enumerate(page.clusters):
        c = "#d32f2f" if i % 2 == 0 else "#1565c0"
        x0, y0, x1, y1 = x0 * kx, y0 * kx, x1 * kx, y1 * kx
        d.rectangle((x0, y0, x1, y1), outline=c, width=3)
        label = f"Р{i + 1}"
        lb = d.textbbox((0, 0), label, font=font)
        lw, lh = lb[2] - lb[0] + 6, lb[3] - lb[1] + 4
        ty = y0 - lh - 2 if y0 - lh - 2 >= 0 else y1 + 2
        ty = min(ty, img.height - lh)
        d.rectangle((x0, ty, x0 + lw, ty + lh), fill=c)
        d.text((x0 + 3, ty + 2 - lb[1]), label, fill="white", font=font)
    return img


def _data_url(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


# ---- figures ----

def figure_box(page: Page, fig: dict[str, Any]) -> tuple[int, int, int, int] | None:
    """A figure of the task → image px: a labeled cluster (id) is exact; a model box is snapped to the drawings."""
    W, H = page.image.size
    pad = 0.018 * W
    if fig["id"].strip():
        m = re.fullmatch(r"\D*(\d{1,2})", fig["id"].strip())
        if m and 1 <= int(m.group(1)) <= len(page.clusters):
            x0, y0, x1, y1 = page.clusters[int(m.group(1)) - 1]
            return int(max(0, x0 - pad)), int(max(0, y0 - pad)), int(min(W, x1 + pad)), int(min(H, y1 + pad))
        return None
    box = fig["box"]
    if len(box) < 4:
        return None
    model = _model_image(page.image)
    kx, ky = W / model.width, H / model.height
    x0, x1 = sorted((float(box[0]) * kx, float(box[2]) * kx))
    y0, y1 = sorted((float(box[1]) * ky, float(box[3]) * ky))
    if x1 - x0 < 8 or y1 - y0 < 8:
        return None
    m = 0.02 * W
    inside = [b for b in page.draws if b[0] >= x0 - m and b[1] >= y0 - m and b[2] <= x1 + m and b[3] <= y1 + m]
    if inside:
        x0, y0 = min(b[0] for b in inside), min(b[1] for b in inside)
        x1, y1 = max(b[2] for b in inside), max(b[3] for b in inside)
    return int(max(0, x0 - pad)), int(max(0, y0 - pad)), int(min(W, x1 + pad)), int(min(H, y1 + pad))


def compose(parts: list[Image.Image]) -> bytes:
    """Several figures of one task → one PNG, stacked vertically."""
    gap = 16
    W = max(p.width for p in parts)
    out = Image.new("RGB", (W, sum(p.height for p in parts) + gap * (len(parts) - 1)), "white")
    y = 0
    for p in parts:
        out.paste(p, ((W - p.width) // 2, y))
        y += p.height + gap
    buf = io.BytesIO()
    out.save(buf, "PNG", optimize=True)
    return buf.getvalue()


# ---- extraction ----

@dataclass
class Parsed:
    kind: str
    text: str
    options: list[str]
    answer: list[str]  # 0-based option indices or accepted values; [] = the source has no answer
    answer_raw: list[str]  # as printed (1-based numbers) — to map it after gluing a continuation
    solution: str
    source: str
    label: str
    figure_note: str  # what the figures show — for the solver
    continues_previous: bool = False  # the end of the last task of the previous page
    image_url: str = ""
    notes: list[str] = field(default_factory=list)


async def extract_band(page: Page, subject: str, head: str, solutions: bool) -> list[dict[str, Any]]:
    content: list[dict[str, Any]] = [{"type": "text", "text": head}]
    if page.text.strip():
        content.append({"type": "text", "text": "Текстовый слой (формул в нём может не быть или они искажены — "
                                                "сверяй с изображением):\n" + page.text})
    model_img = _model_image(page.image)
    content.append({"type": "text", "text": f"Размер изображения: {model_img.width}x{model_img.height} пикселей."})
    if page.clusters:
        content.append({"type": "text", "text": "На изображение нанесены цветные рамки областей-рисунков, подписанные "
                                                "Р1, Р2… — для рисунков используй их номера (id), свой box не пиши."})
    content.append({"type": "image_url", "image_url": {"url": _data_url(_labeled(model_img, page))}})
    system = EXTRACT_SYSTEM.replace("{subject}", subject) + ("" if solutions else NO_SOLUTIONS)
    msg = await groq_chat([{"role": "system", "content": system}, {"role": "user", "content": content}],
                          model=get_settings().groq_vision_model, schema=EXTRACTED, reasoning=None,
                          max_tokens=16000, timeout=240)
    return json.loads(msg["content"])["tasks"]


def _cut_off(e: Exception) -> bool:
    """Truncated output (invalid JSON or Groq's 400 for an unfinished schema) — worth retrying on smaller bands."""
    return isinstance(e, (json.JSONDecodeError, KeyError, TypeError)) or (
        isinstance(e, httpx.HTTPStatusError) and e.response.status_code == 400)


async def extract(page: Page, subject: str, head: str, solutions: bool, depth: int = 0) -> list[tuple[Page, dict]]:
    """Tasks of a band (each with the band its figure boxes refer to); halves the band when the answer was cut off."""
    try:
        return [(page, tk) for tk in await extract_band(page, subject, head, solutions)]
    except Exception as e:
        if not _cut_off(e) or depth >= 2 or page.image.height < 500:
            raise
        log.info("ai extract: splitting a band of %spx (%r)", page.image.height, e)
    y = white_cut(page.image)
    top, bottom = page.split(0, y), page.split(y, page.image.height)
    return (await extract(top, subject, head, solutions, depth + 1)
            + await extract(bottom, subject, head + " Это продолжение предыдущего фрагмента.", solutions, depth + 1))


def _join(a: str, b: str) -> str:
    return f"{a.rstrip()}\n{b.lstrip()}" if a.strip() and b.strip() else (a or b).strip()


def merge(items: list[tuple[Page, dict[str, Any]]]) -> list[dict[str, Any]]:
    """Tasks of the bands in order; a continuation is glued to the task before it. Figures remember their band.
    A continuation at the very start stays separate (`continues_previous`) — it belongs to the previous page."""
    out: list[dict[str, Any]] = []
    for pg, tk in items:
        figs = [(pg, f) for f in tk["figures"]]
        if tk["continues_previous"] and out:
            m = out[-1]
            m["text"] = _join(m["text"], tk["text"])
            m["solution"] = _join(m["solution"], tk["solution"])
            if tk["options"]:
                m["options"] += tk["options"]
                m["kind"] = tk["kind"]
            m["answer"] = m["answer"] or tk["answer"]
            m["figs"] += figs
        elif tk["text"].strip() or tk["continues_previous"]:
            out.append({**tk, "options": list(tk["options"]), "figs": figs})
    return out


_OPT_NUM = re.compile(r"^\s*(?:\d{1,2}|[А-ДA-E])\s*[).]\s*")


_ODD_CHARS = str.maketrans({"\x03": "№", "\x0f": "υ", "\x0e": "", "\x0b": "", "\x0c": "", "\x07": "", "\x08": ""})
_CTRL = re.compile(r"[\x00-\x08\x0b-\x1f]")


def fix_text(s: str, subject: str) -> str:
    # the vision model occasionally emits raw control chars where № and υ should be
    s = decimal_comma(_CTRL.sub("", s.translate(_ODD_CHARS)).strip())
    return latex_fix(upsilon(s) if "физ" in subject.lower() else s)


def normalize(tk: dict[str, Any], subject: str) -> Parsed:
    options = [fix_text(_OPT_NUM.sub("", o), subject) for o in tk["options"] if o.strip()]
    kind = "short" if not options else "multiple" if tk["kind"] == "short" else tk["kind"]
    notes: list[str] = []
    answer: list[str] = []
    raw = [a.strip() for a in tk["answer"] if a.strip()]
    if options and raw:
        idx = _choice(raw, kind, len(options)) or _choice(raw, "multiple", len(options))
        if idx:
            kind = "multiple" if len(idx) > 1 else kind
            answer = [str(i) for i in idx]
        else:
            notes.append(t("parse_note_answer_unread", answer=", ".join(raw)))
    elif raw and not tk["continues_previous"]:
        answer = [fmt(v) if (v := parse_number(a)) is not None else a for a in raw]
    figure_note = "\n".join(fix_text(f["description"], subject) for _, f in tk["figs"] if f["description"].strip())
    return Parsed(kind=kind, text=fix_text(tk["text"], subject), options=options, answer=answer, answer_raw=raw,
                  solution=fix_text(tk["solution"], subject), source=tk["source"].strip()[:200],
                  label=tk["label"].strip().strip(".")[:20], figure_note=figure_note,
                  continues_previous=tk["continues_previous"], notes=notes)


async def _figure(figs: list[tuple[Page, dict[str, Any]]]) -> tuple[str, list[str]]:
    if not figs:
        return "", []
    crops = [pg.image.crop(b) for pg, f in figs if (b := figure_box(pg, f))]
    if not crops:
        return "", [t("parse_note_figure_missing")]
    if not storage.enabled():
        return "", [t("parse_note_figure_storage")]
    try:
        png = await run_in_threadpool(compose, crops)
        key = f"task-images/{uuid.uuid4().hex}.png"
        await storage.put(key, png, "image/png")
    except Exception:
        log.exception("figure upload failed")
        return "", [t("parse_note_figure_storage")]
    return f"/api/{key}", [t("parse_note_figure_check")]


async def parse_page(data: bytes, n: int, pages: int, subject: str, solutions: bool = True) -> list[Parsed]:
    """Page `n` (0-based) of an uploaded file → normalized tasks with uploaded figure crops."""
    bands = await run_in_threadpool(load_page, data, n)
    head = f"Страница {n + 1} из {pages}." if pages > 1 else "Изображение с заданием (заданиями)."
    items: list[tuple[Page, dict[str, Any]]] = []
    for i, pg in enumerate(bands):
        items += await extract(pg, subject, head + (" Нижняя часть страницы — продолжение верхней." if i else ""),
                               solutions)
    out = []
    for tk in merge(items):
        item = normalize(tk, subject)
        item.image_url, notes = await _figure(tk["figs"])
        item.notes += notes
        out.append(item)
    return out


# ---- completion: answer, solution, topic ----

@dataclass
class Completed:
    kind: str
    answer: list[str]
    solution: str
    topic: str
    skills: list[str]
    difficulty: int
    option_notes: list[str]
    status: str  # ok | mismatch | unchecked
    answer_ai: bool  # the answer comes from the AI (the source had none)
    solution_ai: bool
    claimed: str
    ai_answer: str
    solver: str
    notes: list[str]

    def meta(self) -> dict[str, Any]:
        """What gets stored in Task.ai_meta."""
        return {"parse": True, "status": self.status, "answer_ai": self.answer_ai, "solution_ai": self.solution_ai,
                "claimed": self.claimed, "ai_answer": self.ai_answer, "solver": self.solver, "notes": self.notes}


def _answer(raw: list[str], kind: str, n: int) -> list[str]:
    if kind == "short":
        return [fmt(v) if (v := parse_number(a)) is not None else a.strip() for a in raw if a.strip()][:1]
    idx = _choice(raw, kind, n)
    return [str(i) for i in idx] if idx else []


def _same(kind: str, a: list[str], b: list[str]) -> bool:
    if not a or not b:
        return False
    if kind != "short":
        return a == b
    va, vb = parse_number(a[0]), parse_number(b[0])
    return close(va, vb) if va is not None and vb is not None else a[0].strip().lower() == b[0].strip().lower()


def _show(kind: str, answer: list[str]) -> str:
    return "; ".join(answer) if kind == "short" else ", ".join(str(int(a) + 1) for a in answer if a.isdigit())


async def complete(src: Source, picture: str) -> Completed:
    """`src.answer`/`src.solution` — from the source (may be empty), `src.topic` — chosen by the admin (may be empty)."""
    n = len(src.options)
    body = [f"Предмет: {src.subject}", f"Задание:\n{src.text}"]
    if picture:
        body.append(f"Рисунок к заданию (описание):\n{picture}")
    if src.options:
        body.append("Варианты ответа:\n" + _letters(src.options))
    if src.answer:
        body.append("Ответ из источника: " + _show(src.kind, src.answer))
    if src.solution:
        body.append(f"Решение из источника:\n{src.solution}")
    body.append(_tags(src))
    try:
        msg = await groq_chat([{"role": "system", "content": COMPLETE_SYSTEM.replace("{subject}", src.subject)},
                               {"role": "user", "content": "\n\n".join(body)}],
                              schema=COMPLETED, reasoning="medium", max_tokens=12000, timeout=180)
        data = json.loads(msg["content"])
    except (httpx.HTTPError, KeyError, json.JSONDecodeError) as e:
        raise RewriteError from e

    kind = "short" if not n else src.kind if src.answer or data["kind"] == "short" else data["kind"]
    own = _answer(data["answer"], kind, n)
    if kind == "single" and not own and n:
        own = _answer(data["answer"], "multiple", n)
        kind = "multiple" if len(own) > 1 else kind
    notes: list[str] = []
    solver = ""
    if src.answer:
        answer, answer_ai = src.answer, False
        status = "unchecked" if not own else "ok" if _same(kind, own, answer) else "mismatch"
        if status == "mismatch":
            notes.append(t("parse_note_source_differs", ai=_show(kind, own)))
    elif not own:
        answer, answer_ai, status = [], True, "unchecked"
        notes.append(t("parse_note_no_answer"))
    else:
        answer, answer_ai = own, True
        res = await solve(src, {"text": src.text, "options": src.options}, picture)
        solver = res or ""
        if res is None:
            status = "unchecked"
            notes.append(t("ai_note_solver_failed"))
        else:
            got = _answer([res if kind == "short" else re.match(r"[\d\s,;и]*", res).group(0)], kind, n)
            status = "ok" if _same(kind, got, own) else "mismatch"
            if status == "mismatch":
                notes.append(t("parse_note_solver_differs", solver=_show(kind, got) or solver))
    solution = src.solution or fix_text(data["solution"], src.subject)
    option_notes = [x.strip()[:300] for x in data["option_notes"]][:n] if n else []
    return Completed(kind=kind, answer=answer, solution=solution, topic=(src.topic or data["topic"]).strip()[:200],
                     skills=clean_skills(data["skills"]), difficulty=min(3, max(1, int(data["difficulty"] or 1))),
                     option_notes=option_notes if len(option_notes) == n else [], status=status, answer_ai=answer_ai,
                     solution_ai=not src.solution, claimed=_show(kind, answer), ai_answer=_show(kind, own),
                     solver=solver, notes=notes)
