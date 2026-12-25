"""AI explanations behind one small interface.

To plug in a real model, add a class with `name` and `async explain(req) -> str` (use `build_prompt(req)` for the
messages), register it in `_PROVIDERS` and set AI_PROVIDER. Empty AI_PROVIDER = the demo stub in development and
no AI in production.
"""
import asyncio
import logging
import re
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx

from .config import get_settings

log = logging.getLogger(__name__)

SYSTEM_PROMPT = (
    "Ты — доброжелательный репетитор Skillio, который готовит школьников Беларуси к централизованному тестированию (ЦТ). "
    "Объясняй по-русски, коротко и по шагам, как сильный ученик объяснил бы другу. Не просто называй ответ, а показывай "
    "ход рассуждений и типичную ловушку в задании. Формулы пиши в LaTeX между знаками $...$. "
    "Если ученик ответил неверно — мягко покажи, где именно ошибка. Заканчивай одним коротким советом, как не "
    "ошибиться в похожем задании на ЦТ."
)


@dataclass
class ExplainRequest:
    subject: str
    text: str
    options: list[str]
    correct: list[str]
    solution: str
    student_answer: list[str] = field(default_factory=list)
    question: str = ""

    def show(self, answer: list[str]) -> str:
        if not self.options:
            return ", ".join(answer) or "—"
        return "; ".join(f"{int(a) + 1}) {self.options[int(a)]}" for a in answer if a.isdigit() and int(a) < len(self.options)) or "—"


def build_prompt(r: ExplainRequest) -> list[dict[str, str]]:
    """Chat messages for an LLM provider."""
    parts = [f"Предмет: {r.subject}", f"Задание:\n{r.text}"]
    if r.options:
        parts.append("Варианты ответа:\n" + "\n".join(f"{i}) {o}" for i, o in enumerate(r.options, 1)))
    parts += [f"Правильный ответ: {r.show(r.correct)}", f"Ответ ученика: {r.show(r.student_answer)}"]
    if r.solution:
        parts.append(f"Авторское решение (опирайся на него):\n{r.solution}")
    parts.append(f"Вопрос ученика: {r.question}" if r.question else "Объясни решение этого задания.")
    return [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": "\n\n".join(parts)}]


class Provider(Protocol):
    name: str
    demo: bool

    async def explain(self, req: ExplainRequest) -> str: ...


def usage_row(u: "Usage", kind: str, user_id=None, task_id=None):
    from .models import AiRequest

    return AiRequest(user_id=user_id, task_id=task_id, kind=kind, model=u.model, prompt_tokens=u.prompt_tokens,
                     completion_tokens=u.completion_tokens, cost_micros=u.cost_micros)


class Stub:
    """Development stand-in: answers from the stored solution so the whole flow can be tried without an API key."""
    name, demo = "stub", True

    async def explain(self, req: ExplainRequest) -> str:
        right = req.correct == req.student_answer or (not req.options and req.student_answer and
                                                       req.student_answer[0].strip().lower() in [c.lower() for c in req.correct])
        lines = [
            "Верно! Давай закрепим, почему это так." if right else
            f"Твой ответ: {req.show(req.student_answer)}. Правильный: {req.show(req.correct)}. Разберём, где ловушка.",
            req.solution or "Подробный разбор для этого задания пока не добавлен — попробуй выписать, что дано и что нужно найти.",
        ]
        if req.question:
            lines.append(f"Твой вопрос: «{req.question}». Когда ИИ-репетитор будет подключён, здесь появится персональный ответ.")
        lines.append("Совет: на ЦТ сначала реши задание сам, а варианты ответа используй для проверки.")
        return "\n\n".join(lines)


# USD per 1M tokens (input, output) — Groq price list; unknown models are counted at zero cost
PRICES: dict[str, tuple[float, float]] = {
    "openai/gpt-oss-120b": (0.33, 0.71),
    "openai/gpt-oss-20b": (0.17, 0.36),
    "qwen/qwen3.8-27b": (0.80, 4.00),
}


@dataclass
class Usage:
    calls: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost_micros: int = 0
    models: set[str] = field(default_factory=set)

    def add(self, model: str, usage: dict[str, Any]) -> None:
        p, c = int(usage.get("prompt_tokens") or 0), int(usage.get("completion_tokens") or 0)
        pin, pout = PRICES.get(model, (0.0, 0.0))
        self.calls += 1
        self.prompt_tokens += p
        self.completion_tokens += c
        self.cost_micros += round(p * pin + c * pout)  # tokens × USD/1M = micro-dollars
        self.models.add(model)

    @property
    def model(self) -> str:
        return ", ".join(sorted(self.models))[:80]


_usage: ContextVar[Usage | None] = ContextVar("ai_usage", default=None)


@contextmanager
def track():
    """Collect token usage of every groq_chat call inside the block (including concurrent sub-tasks)."""
    u = Usage()
    token = _usage.set(u)
    try:
        yield u
    finally:
        _usage.reset(token)


async def groq_chat(
    messages: list[dict[str, Any]], *, model: str | None = None, schema: dict | None = None, json_mode: bool = False,
    reasoning: str | None = "medium", tools: list[dict] | None = None, max_tokens: int = 16000, timeout: float = 180,
) -> dict[str, Any]:
    """One chat completion on Groq (OpenAI-compatible). Returns the assistant message dict.

    `schema` = strict structured output (constrained decoding, gpt-oss / qwen); `reasoning` = reasoning_effort for
    reasoning models (None to omit); `tools` e.g. [{"type": "code_interpreter"}] — built-in Python on gpt-oss.
    """
    s = get_settings()
    body: dict[str, Any] = {"model": model or s.groq_model, "messages": messages,
                            "max_completion_tokens": min(max_tokens, s.groq_max_tokens)}
    if reasoning:
        body["reasoning_effort"] = reasoning
    if schema:
        body["response_format"] = {"type": "json_schema", "json_schema": {"name": "result", "strict": True, "schema": schema}}
    elif json_mode:
        body["response_format"] = {"type": "json_object"}
    if tools:
        body["tools"] = tools
    async with httpx.AsyncClient(timeout=timeout) as c:
        for attempt in range(8):
            r = await c.post(f"{s.groq_base_url}/chat/completions", json=body,
                             headers={"Authorization": f"Bearer {s.groq_api_key}"})
            over = re.search(r"Limit (\d+), Requested (\d+)", r.text) if r.status_code in (413, 429) else None
            if over and r.status_code == 413 and body["max_completion_tokens"] > 1500 and attempt < 7:
                body["max_completion_tokens"] -= int(over.group(2)) - int(over.group(1)) + 300  # prompt + completion > TPM
                continue
            if over and r.status_code == 429 and body["max_completion_tokens"] > 600 and attempt < 7:
                # expected output > output tokens/min (OTPM): the estimate grows slower than max_tokens — shrink it hard
                limit, requested = int(over.group(1)), int(over.group(2))
                body["max_completion_tokens"] = max(600, int(body["max_completion_tokens"] * (limit / requested) ** 2 * 0.9))
                continue
            if r.status_code not in (429, 500, 502, 503) or attempt == 7:
                break
            wait = r.headers.get("retry-after", "")  # 429 = tokens/requests per minute exhausted: wait it out
            await asyncio.sleep(min(float(wait) if wait.replace(".", "", 1).isdigit() else 2 ** attempt * 2, 60))
        if r.is_error:
            log.warning("groq %s %s: %s", body["model"], r.status_code, r.text[:500])
        r.raise_for_status()
    data = r.json()
    if (u := _usage.get()) is not None:
        u.add(body["model"], data.get("usage") or {})
    return data["choices"][0]["message"]


class Groq:
    name, demo = "groq", False

    async def explain(self, req: ExplainRequest) -> str:
        msg = await groq_chat(build_prompt(req), reasoning="low", max_tokens=4000, timeout=60)
        return (msg.get("content") or "").strip()


_PROVIDERS: dict[str, type] = {"stub": Stub, "groq": Groq}


def get_ai() -> Provider | None:
    cls = _PROVIDERS.get(get_settings().ai)
    return cls() if cls else None
