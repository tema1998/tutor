"""Plans live in code: change prices/features here, names and feature texts — in frontend/src/i18n (billing.plans).

`features` are on/off capabilities checked with `require_feature("api")`,
`limits` are numeric quotas checked with `ensure_limit(plan, "projects", used)`; missing key = 0.
"""
from dataclasses import dataclass, field

from ..config import get_settings


@dataclass(frozen=True)
class Plan:
    id: str
    name: str
    price: int = 0  # per month, minor units of BILLING_CURRENCY (1900 = 19.00 BYN)
    features: frozenset[str] = frozenset()
    limits: dict[str, int] = field(default_factory=dict)

    @property
    def is_free(self) -> bool:
        return self.price == 0

    @property
    def currency(self) -> str:
        return get_settings().billing_currency

    def has(self, feature: str) -> bool:
        return feature in self.features

    def limit(self, key: str) -> int:
        return self.limits.get(key, 0)


UNLIMITED = 1_000_000

# daily_tasks: trainer answers per day; weekly_exams: mock CT runs per 7 days; daily_ai: AI explanations per day
FREE = Plan("free", "Старт", limits={"daily_tasks": 20, "weekly_exams": 1, "daily_ai": 3})

PLANS: dict[str, Plan] = {p.id: p for p in (
    FREE,
    Plan("standard", "Стандарт", 1990, frozenset({"unlimited"}),
         {"daily_tasks": UNLIMITED, "weekly_exams": UNLIMITED, "daily_ai": 15}),
    Plan("premium", "Премиум", 3490, frozenset({"unlimited", "ai_plus"}),
         {"daily_tasks": UNLIMITED, "weekly_exams": UNLIMITED, "daily_ai": 200}),
)}


def get_plan(plan_id: str | None) -> Plan:
    return PLANS.get(plan_id or "", FREE)
