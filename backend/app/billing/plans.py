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


FREE = Plan("free", "Free", limits={"projects": 3})

PLANS: dict[str, Plan] = {p.id: p for p in (
    FREE,
    Plan("pro", "Pro", 1900, frozenset({"export", "priority_support"}), {"projects": 50}),
    Plan("business", "Business", 4900, frozenset({"export", "priority_support", "api"}), {"projects": 1000}),
)}


def get_plan(plan_id: str | None) -> Plan:
    return PLANS.get(plan_id or "", FREE)
