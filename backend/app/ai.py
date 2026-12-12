"""AI explanations behind one small interface.

To plug in a real model, add a class with `name` and `async explain(req) -> str` (use `build_prompt(req)` for the
messages), register it in `_PROVIDERS` and set AI_PROVIDER. Empty AI_PROVIDER = the demo stub in development and
no AI in production.
"""
from dataclasses import dataclass, field
from typing import Protocol

from .config import get_settings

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


_PROVIDERS: dict[str, type] = {"stub": Stub}


def get_ai() -> Provider | None:
    cls = _PROVIDERS.get(get_settings().ai)
    return cls() if cls else None
