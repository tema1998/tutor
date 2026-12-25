"""API models for subjects, tasks, the trainer, mock exams, statistics and families."""
import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .i18n import t
from .schemas import PlanOut

Kind = Literal["single", "multiple", "short"]
Part = Literal["A", "B"]
USERNAME = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,39}$")


def clean_tags(v: list[str]) -> list[str]:
    out: list[str] = []
    for s in v:
        s = " ".join(s.split()).strip(".;, ")[:60]
        if s and s.lower() not in {x.lower() for x in out}:
            out.append(s)
    return out[:8]


class TopicOut(BaseModel):
    id: uuid.UUID
    title: str
    tasks: int = 0
    chapter: str = ""
    theory: list["TheoryRow"] = Field(default_factory=list)
    guide: list["TheoryBlock"] = Field(default_factory=list)


class TheoryRow(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    formula: str = Field(min_length=1, max_length=500)
    note: str = Field("", max_length=300)


class TheoryBlock(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    body: str = Field(min_length=1, max_length=1200)


class SubjectOut(BaseModel):
    id: str
    name: str
    exam_minutes: int
    tasks: int
    exams: int
    topics: list[TopicOut]


class TaskOut(BaseModel):
    """What a student sees: no answer, no solution."""
    id: uuid.UUID
    subject_id: str
    topic_id: uuid.UUID | None
    topic: str
    part: str
    kind: str
    text: str
    image_url: str
    options: list[str]
    points: int
    difficulty: int


class Quota(BaseModel):
    limit: int | None  # None = unlimited
    used: int
    left: int | None


class LimitsOut(BaseModel):
    plan: PlanOut
    daily_tasks: Quota
    weekly_exams: Quota
    daily_ai: Quota


class NextTaskOut(BaseModel):
    task: TaskOut | None
    left: int | None
    reason: str = ""  # review | weak | new | repeat
    note: str = ""  # for reviews: the typical mistake made before


class AnswerIn(BaseModel):
    task_id: uuid.UUID
    answer: list[str] = Field(default_factory=list, max_length=10)
    mode: Literal["trainer", "review"] = "trainer"

    @field_validator("answer")
    @classmethod
    def _short(cls, v: list[str]) -> list[str]:
        return [str(x)[:200] for x in v]


class AnswerOut(BaseModel):
    correct: bool
    correct_answer: list[str]
    solution: str
    left: int | None
    mistake: str | None = None  # added | progress | resolved


class MistakeOut(BaseModel):
    id: uuid.UUID
    task: TaskOut
    status: str
    wrong_count: int
    correct_streak: int
    need: int
    error_note: str
    skills: list[str]
    last_wrong_at: datetime
    next_review_at: datetime
    resolved_at: datetime | None


class MistakeSummary(BaseModel):
    open: int
    due: int
    resolved: int


class SkillCount(BaseModel):
    skill: str
    open: int


class MistakesOut(BaseModel):
    summary: MistakeSummary
    skills: list[SkillCount]
    items: list[MistakeOut]


class ReviewNextOut(BaseModel):
    task: TaskOut | None
    mistake: MistakeOut | None
    kind: str = ""  # analog | original
    can_generate: bool = False
    left: int | None = None


class ReportIn(BaseModel):
    reason: Literal["answer", "condition", "image", "solution", "other"]
    message: str = Field("", max_length=1000)


class ExplainIn(BaseModel):
    question: str = Field("", max_length=1000)


class ExplainOut(BaseModel):
    text: str
    left: int | None
    demo: bool


class TopicStats(BaseModel):
    id: uuid.UUID
    title: str
    total: int
    correct: int
    accuracy: float | None
    status: Literal["new", "weak", "medium", "strong"]


class ExamPoint(BaseModel):
    id: uuid.UUID
    date: datetime
    score: int


class SubjectStats(BaseModel):
    id: str
    name: str
    total: int
    correct: int
    accuracy: float | None
    forecast: int | None
    exams: list[ExamPoint]
    topics: list[TopicStats]


class DayStats(BaseModel):
    date: str
    count: int
    correct: int


class StatsOut(BaseModel):
    student: str
    streak: int
    today: int
    week: int
    total: int
    accuracy: float | None
    activity: list[DayStats]
    subjects: list[SubjectStats]


class VariantOut(BaseModel):
    id: uuid.UUID
    subject_id: str
    title: str
    description: str
    minutes: int
    tasks: int
    attempts: int
    best_score: int | None
    active_session_id: uuid.UUID | None


class ExamAnswerIn(BaseModel):
    task_id: uuid.UUID
    answer: list[str] = Field(default_factory=list, max_length=10)


class ReviewItem(BaseModel):
    correct: bool
    correct_answer: list[str]
    solution: str


class ExamResult(BaseModel):
    score: int
    points: int
    max_points: int
    correct: int
    total: int
    review: dict[str, ReviewItem]


class ExamSessionOut(BaseModel):
    id: uuid.UUID
    variant_id: uuid.UUID | None
    subject_id: str
    title: str
    started_at: datetime
    deadline: datetime
    finished_at: datetime | None
    server_time: datetime
    tasks: list[TaskOut]
    answers: dict[str, list[str]]
    result: ExamResult | None


class ExamHistoryItem(BaseModel):
    id: uuid.UUID
    subject_id: str
    title: str
    started_at: datetime
    finished_at: datetime | None
    score: int | None
    correct: int
    total: int


# ---- family ----

def _username(v: str) -> str:
    v = v.strip().lower()
    if not USERNAME.match(v):
        raise ValueError(t("username_invalid"))
    return v


def _password(v: str) -> str:
    from .schemas import _strong
    return _strong(v)


class ChildIn(BaseModel):
    full_name: str = Field(min_length=1, max_length=120)
    username: str = Field(max_length=40)
    password: str = Field(min_length=8, max_length=128)

    _u = field_validator("username")(_username)
    _p = field_validator("password")(_password)


class ChildPatch(BaseModel):
    full_name: str | None = Field(None, min_length=1, max_length=120)
    password: str | None = Field(None, min_length=8, max_length=128)

    _p = field_validator("password")(_password)


class ChildOut(BaseModel):
    id: uuid.UUID
    full_name: str
    username: str | None
    email: str | None
    managed: bool
    created_at: datetime
    last_active: datetime | None
    plan: PlanOut
    plan_until: datetime | None
    week: int
    accuracy: float | None


class InviteOut(BaseModel):
    url: str
    token: str
    expires_at: datetime


class LinkIn(BaseModel):
    token: str = Field(max_length=2048)


class ParentOut(BaseModel):
    full_name: str
    email: str | None


# ---- admin content ----

class SubjectIn(BaseModel):
    id: str = Field(pattern=r"^[a-z][a-z0-9_]{1,29}$")
    name: str = Field(min_length=1, max_length=80)
    position: int = 0
    exam_minutes: int = Field(120, ge=10, le=600)
    is_active: bool = True


class SubjectPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=80)
    position: int | None = None
    exam_minutes: int | None = Field(None, ge=10, le=600)
    is_active: bool | None = None


class SubjectAdminOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    position: int
    exam_minutes: int
    is_active: bool
    tasks: int = 0
    published: int = 0
    variants: int = 0


class TopicIn(BaseModel):
    subject_id: str = Field(max_length=30)
    title: str = Field(min_length=1, max_length=200)
    position: int = 0
    chapter: str = Field("", max_length=80)
    theory: list[TheoryRow] = Field(default_factory=list, max_length=40)
    guide: list[TheoryBlock] = Field(default_factory=list, max_length=6)


class TopicPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    position: int | None = None
    chapter: str | None = Field(None, max_length=80)
    theory: list[TheoryRow] | None = Field(None, max_length=40)
    guide: list[TheoryBlock] | None = Field(None, max_length=6)


class TopicAdminOut(BaseModel):
    id: uuid.UUID
    subject_id: str
    title: str
    position: int
    tasks: int = 0
    chapter: str = ""
    theory: list[TheoryRow] = Field(default_factory=list)
    guide: list[TheoryBlock] = Field(default_factory=list)


class TaskIn(BaseModel):
    subject_id: str = Field(max_length=30)
    topic_id: uuid.UUID | None = None
    part: Part = "A"
    kind: Kind = "single"
    text: str = Field(min_length=1, max_length=10000)
    image_url: str = Field("", max_length=500)
    options: list[str] = Field(default_factory=list, max_length=10)
    answer: list[str] = Field(default_factory=list, max_length=10)
    solution: str = Field("", max_length=20000)
    difficulty: int = Field(1, ge=1, le=3)
    points: int = Field(1, ge=1, le=10)
    source: str = Field("", max_length=200)
    is_published: bool = False
    skills: list[str] = Field(default_factory=list, max_length=8)
    option_notes: list[str] = Field(default_factory=list, max_length=10)
    cluster_id: uuid.UUID | None = None

    @field_validator("text", "solution", "source", "image_url")
    @classmethod
    def _strip(cls, v: str) -> str:
        return v.strip()

    @field_validator("skills")
    @classmethod
    def _skills(cls, v: list[str]) -> list[str]:
        return clean_tags(v)

    @model_validator(mode="after")
    def _consistent(self):
        self.option_notes = [n.strip()[:300] for n in self.option_notes] if len(self.option_notes) == len(self.options) else []
        self.options = [o.strip()[:1000] for o in self.options]
        self.answer = [a.strip()[:200] for a in self.answer if a.strip()]
        if self.kind == "short":
            self.options = []
            if not self.answer:
                raise ValueError(t("task_invalid_answer"))
            return self
        if len(self.options) < 2 or any(not o for o in self.options):
            raise ValueError(t("task_invalid_options"))
        valid = {str(i) for i in range(len(self.options))}
        self.answer = sorted(set(self.answer), key=lambda a: int(a) if a.isdigit() else -1)
        if not self.answer or any(a not in valid for a in self.answer) or (self.kind == "single" and len(self.answer) != 1):
            raise ValueError(t("task_invalid_answer"))
        return self


class TaskAdminOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    subject_id: str
    topic_id: uuid.UUID | None
    part: str
    kind: str
    text: str
    image_url: str
    options: list[str]
    answer: list[str]
    solution: str
    difficulty: int
    points: int
    source: str
    is_published: bool
    skills: list[str] = []
    cluster_id: uuid.UUID | None = None
    origin: str = "manual"
    option_notes: list[str] = []
    ai_meta: dict = {}
    reports: int = 0
    created_at: datetime
    updated_at: datetime


class TaskListOut(BaseModel):
    items: list[TaskAdminOut]
    total: int


class TaskImportRow(BaseModel):
    """One CSV row: `number` (A1..A99 / B1..B99) sets part and difficulty; `topic` is a title, created if missing."""
    number: str = Field(min_length=1, max_length=10)
    topic: str = Field("", max_length=200)
    kind: Kind = "single"
    text: str = Field(min_length=1, max_length=10000)
    image_url: str = Field("", max_length=500)
    options: list[str] = Field(default_factory=list, max_length=10)
    answer: list[str] = Field(default_factory=list, max_length=10)
    solution: str = Field("", max_length=20000)
    points: int = Field(1, ge=1, le=10)
    source: str = Field("", max_length=200)
    is_published: bool = False
    skills: list[str] = Field(default_factory=list, max_length=8)
    difficulty: int | None = Field(None, ge=1, le=3)  # None = from the task number
    option_notes: list[str] = Field(default_factory=list, max_length=10)
    ai_meta: dict = Field(default_factory=dict)
    origin: Literal["import", "ai"] = "import"

    @field_validator("number", "topic", "text", "image_url", "solution", "source")
    @classmethod
    def _strip(cls, v: str) -> str:
        return v.strip()


class TaskImportIn(BaseModel):
    subject_id: str = Field(max_length=30)
    items: list[TaskImportRow] = Field(min_length=1, max_length=200)


class TaskImportResult(BaseModel):
    index: int
    number: str
    ok: bool
    id: uuid.UUID | None = None
    topic_id: uuid.UUID | None = None
    error: str = ""


class TaskRewriteIn(BaseModel):
    """A task as the admin sees it in the import (answers are 0-based option indices or accepted values)."""
    subject_id: str = Field(max_length=30)
    topic: str = Field("", max_length=200)
    part: Part = "A"
    kind: Kind = "single"
    text: str = Field(min_length=1, max_length=10000)
    image_url: str = Field("", max_length=500)
    options: list[str] = Field(default_factory=list, max_length=10)
    answer: list[str] = Field(default_factory=list, max_length=10)
    solution: str = Field("", max_length=20000)
    hint: str = Field("", max_length=500)


class TaskRewriteOut(BaseModel):
    kind: str
    text: str
    options: list[str]
    answer: list[str]
    solution: str
    image_url: str
    image_strategy: str  # none | keep | plot | manual
    image_note: str
    option_notes: list[str]
    changes: str
    status: str  # ok | mismatch | unchecked
    claimed: str
    computed: str
    solver: str
    notes: list[str]
    topic: str = ""
    skills: list[str] = []
    difficulty: int = 1
    meta: dict = {}


class TaskParsedOut(BaseModel):
    """A task read from a screenshot/PDF (answers 0-based; empty = not in the source)."""
    kind: str
    text: str
    options: list[str]
    answer: list[str]
    answer_raw: list[str]
    solution: str
    source: str
    label: str
    figure_note: str
    continues_previous: bool
    image_url: str
    notes: list[str]


class TaskParseFileOut(BaseModel):
    file_id: str
    pages: int


class TaskParseOut(BaseModel):
    tasks: list[TaskParsedOut]


class TaskCompleteIn(BaseModel):
    subject_id: str = Field(max_length=30)
    topic: str = Field("", max_length=200)
    kind: Kind = "single"
    text: str = Field(min_length=1, max_length=10000)
    options: list[str] = Field(default_factory=list, max_length=10)
    answer: list[str] = Field(default_factory=list, max_length=10)
    solution: str = Field("", max_length=20000)
    figure_note: str = Field("", max_length=10000)


class TaskCompleteOut(BaseModel):
    kind: str
    answer: list[str]
    solution: str
    topic: str
    skills: list[str]
    difficulty: int
    option_notes: list[str]
    status: str  # ok | mismatch | unchecked
    answer_ai: bool
    solution_ai: bool
    claimed: str
    ai_answer: str
    solver: str
    notes: list[str]
    meta: dict


class AnalogIn(BaseModel):
    hint: str = Field("", max_length=500)


class AnalogOut(BaseModel):
    task: "TaskAdminOut"
    status: str
    notes: list[str]


class ReportAdminOut(BaseModel):
    id: uuid.UUID
    task_id: uuid.UUID
    task_text: str
    subject_id: str
    user: str
    reason: str
    message: str
    status: str
    created_at: datetime


class ReportPatch(BaseModel):
    status: Literal["new", "fixed", "rejected"]


class AiUsageRow(BaseModel):
    key: str  # kind or day
    requests: int
    prompt_tokens: int
    completion_tokens: int
    cost_usd: float


class AiUsageOut(BaseModel):
    days: int
    total: AiUsageRow
    by_kind: list[AiUsageRow]
    by_day: list[AiUsageRow]


class ImageFetchIn(BaseModel):
    url: str = Field(min_length=8, max_length=1000)


class VariantIn(BaseModel):
    subject_id: str = Field(max_length=30)
    title: str = Field(min_length=1, max_length=200)
    description: str = Field("", max_length=1000)
    minutes: int = Field(120, ge=5, le=600)
    task_ids: list[uuid.UUID] = Field(default_factory=list, max_length=100)
    is_published: bool = False


class VariantPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    description: str | None = Field(None, max_length=1000)
    minutes: int | None = Field(None, ge=5, le=600)
    task_ids: list[uuid.UUID] | None = Field(None, max_length=100)
    is_published: bool | None = None


class VariantGenerateIn(BaseModel):
    subject_id: str = Field(max_length=30)
    title: str = Field(min_length=1, max_length=200)
    part_a: int = Field(18, ge=0, le=60)
    part_b: int = Field(12, ge=0, le=40)
    minutes: int = Field(120, ge=5, le=600)


class VariantAdminOut(BaseModel):
    id: uuid.UUID
    subject_id: str
    title: str
    description: str
    minutes: int
    task_ids: list[uuid.UUID]
    is_published: bool
    created_at: datetime
    sessions: int = 0
class QuoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    author: str = Field("", max_length=120)


class QuotePatch(BaseModel):
    text: str | None = Field(None, min_length=1, max_length=500)
    author: str | None = Field(None, max_length=120)
    is_active: bool | None = None


class QuoteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    text: str
    author: str
    is_active: bool
    position: int
    created_at: datetime


class QuotePublicOut(BaseModel):
    text: str
    author: str
