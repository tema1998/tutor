import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "../i18n";

export type Plan = { id: string; name: string; price: number; currency: string; features: string[]; limits: Record<string, number> };

export function useMoney() {
  const { locale } = useI18n();
  return (amount: number, currency: string) =>
    new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: amount % 100 ? 2 : 0 }).format(amount / 100);
}

/** Plan cards for the pricing section and the billing page; `action` renders the buttons of each card. */
export function PlanCards({ plans, current, action }: { plans: Plan[]; current?: string; action: (p: Plan) => ReactNode }) {
  const { t } = useI18n();
  const b = t.billing;
  const money = useMoney();
  return (
    <div className="plans">
      {plans.map((p) => {
        const info = b.plans[p.id] ?? { tagline: "", features: [] };
        return (
          <article key={p.id} className={`glass plan-card${current === p.id ? " current" : ""}${p.id === "standard" ? " featured" : ""}`}>
            <div className="plan-head"><h3>{p.name}</h3>{current === p.id && <span className="badge accent">{b.currentBadge}</span>}</div>
            <p className="muted">{info.tagline}</p>
            <div className="plan-price"><b>{p.price ? money(p.price, p.currency) : b.free}</b>{p.price > 0 && <span className="muted">{b.perMonth}</span>}</div>
            <ul>{info.features.map((f: string) => <li key={f}><Check size={14} />{f}</li>)}</ul>
            <div className="plan-actions">{action(p)}</div>
          </article>
        );
      })}
    </div>
  );
}
