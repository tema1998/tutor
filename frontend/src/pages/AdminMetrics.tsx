import { motion } from "framer-motion";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

type Point = { date: string; dau: number; paying: number; mrr: number };
type Metrics = {
  currency: string; window_days: number; dau: number; wau: number; mau: number; stickiness: number;
  users: number; paying: number; conversion: number; mrr: number; arr: number; arpu: number; revenue: number;
  new_paying: number; churned: number; churn_rate: number; mrr_churn_rate: number;
  plans: { plan: string; count: number; mrr: number }[]; series: Point[];
};
type Card = { label: string; value: string | number; unit?: string; hint?: string };

export default function AdminMetrics() {
  const toast = useToast();
  const { t, locale } = useI18n();
  const a = t.admin;
  const m = a.metrics;
  const [data, setData] = useState<Metrics | null>(null);

  const errText = t.common.error;
  const load = useCallback(
    () => api<Metrics>("/admin/metrics").then(setData).catch((e) => toast(e instanceof ApiError ? e.message : errText, "err")),
    [toast, errText],
  );
  useEffect(() => { load(); }, [load]);

  if (!data) return null;
  const money = (v: number) => (v / 100).toLocaleString(locale, { minimumFractionDigits: v % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const pct = (v: number) => v.toLocaleString(locale, { style: "percent", maximumFractionDigits: 1 });
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short" });
  const cur = data.currency;

  const activity: Card[] = [
    { label: m.dau, value: data.dau }, { label: m.wau, value: data.wau }, { label: m.mau, value: data.mau },
    { label: m.stickiness, value: pct(data.stickiness), hint: "DAU / MAU" },
    { label: m.users, value: data.users },
    { label: m.conversion, value: pct(data.conversion), hint: m.payingOf(data.paying, data.users) },
  ];
  const revenue: Card[] = [
    { label: "MRR", value: money(data.mrr), unit: cur }, { label: "ARR", value: money(data.arr), unit: cur },
    { label: "ARPU", value: money(data.arpu), unit: cur, hint: m.perMonth },
    { label: m.revenue(data.window_days), value: money(data.revenue), unit: cur },
    { label: m.churn, value: pct(data.churn_rate), hint: m.churned(data.churned, data.new_paying) },
    { label: m.mrrChurn, value: pct(data.mrr_churn_rate), hint: m.window(data.window_days) },
  ];

  const cards = (list: Card[], offset = 0) => (
    <div className="admin-stats">
      {list.map((c, i) => (
        <motion.div className="glass stat" key={c.label} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: (i + offset) * 0.03 }}>
          <span className="panel-label mono">{c.label.toUpperCase()}</span>
          <b>{c.value}{c.unit && <small> {c.unit}</small>}</b>
          {c.hint && <small className="muted mono stat-hint">{c.hint}</small>}
        </motion.div>
      ))}
    </div>
  );

  const chart = (title: string, total: string, key: "dau" | "mrr", fmt: (v: number) => string | number) => {
    const max = Math.max(1, ...data.series.map((p) => p[key]));
    return (
      <section className="glass panel" aria-label={title}>
        <div className="panel-top"><h2>{title}</h2><span className="progress-count">{total}</span></div>
        <div className="bars wide">
          {data.series.map((p) => (
            <div key={p.date} className="bar" title={`${day(p.date)}: ${fmt(p[key])}`}>
              <span style={{ height: `${(p[key] / max) * 100}%` }} className={p[key] ? "on" : ""} />
              <small className="mono">{p.date.slice(8)}</small>
            </div>
          ))}
        </div>
      </section>
    );
  };

  return (
    <>
      <div className="metrics-head">
        <h2>{m.activity}</h2>
        <button className="icon-btn" aria-label={t.common.refresh} title={t.common.refresh} onClick={load}><RefreshCw size={16} /></button>
      </div>
      {cards(activity)}
      <h2 className="metrics-head">{m.revenueTitle}</h2>
      {cards(revenue, activity.length)}
      <div className="metrics-charts">
        {chart(m.dauChart(data.window_days), String(data.dau), "dau", (v) => v)}
        {chart(m.mrrChart(data.window_days), `${money(data.mrr)} ${cur}`, "mrr", (v) => `${money(v)} ${cur}`)}
      </div>
      <section className="glass panel admin-users">
        <div className="panel-top"><h2>{m.plans} <span className="muted">· {data.paying}</span></h2></div>
        <div className="table-wrap">
          <table className="admin-table">
            <thead><tr><th>{m.colPlan}</th><th>{m.colCustomers}</th><th>MRR</th><th>{m.colShare}</th></tr></thead>
            <tbody>
              {data.plans.map((p) => (
                <tr key={p.plan}>
                  <td><b>{p.plan}</b></td><td>{p.count}</td><td>{money(p.mrr)} {cur}</td><td>{pct(data.mrr ? p.mrr / data.mrr : 0)}</td>
                </tr>
              ))}
              {!data.plans.length && <tr><td colSpan={4} className="muted empty">{m.noPaying}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
