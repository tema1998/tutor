import { motion } from "framer-motion";
import { CreditCard, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import type { Child } from "./Family";
import { PlanCards, useMoney, type Plan } from "../components/Plans";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

type Subscription = {
  plan: string; status: string; current_period_end: string; auto_renew: boolean; has_card: boolean;
  card_last4: string; card_brand: string; next_retry_at: string | null;
};
type BillingInfo = { enabled: boolean; plan: Plan; subscription: Subscription | null };
type Payment = {
  id: string; user_id: string | null; plan: string; kind: string; amount: number; currency: string; status: string; message: string;
  card_last4: string; created_at: string; paid_at: string | null; period_end: string | null;
};

const BADGE: Record<string, string> = { succeeded: "ok", failed: "bad", pending: "accent" };

export default function Billing() {
  const { user } = useAuth();
  const parent = user!.role === "parent";
  const { t, locale } = useI18n();
  const b = t.billing;
  const toast = useToast();
  const money = useMoney();
  const [info, setInfo] = useState<BillingInfo | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [params, setParams] = useSearchParams();
  const [kids, setKids] = useState<Child[] | null>(parent ? null : []);
  const [student, setStudent] = useState(params.get("student") ?? "");
  const qs = student ? `?student_id=${student}` : "";
  useEffect(() => {
    if (!parent) return;
    api<Child[]>("/family/children").then((k) => { setKids(k); setStudent((s) => s || k[0]?.id || ""); }).catch(() => setKids([]));
  }, [parent]);

  const date = (d: string | null) => d ? new Date(d).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) : "—";
  const errText = t.common.error;
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : errText, "err"), [toast, errText]);
  const load = useCallback(() => {
    if (parent && !student) return;
    api<BillingInfo>(`/billing${qs}`).then(setInfo).catch(fail);
    api<Payment[]>("/billing/payments").then(setPayments).catch(fail);
  }, [fail, parent, student, qs]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api<Plan[]>("/billing/plans").then(setPlans).catch(fail); }, [fail]);

  // back from the payment page: the webhook may not have arrived yet, so poll (the API also asks the provider)
  const returned = params.get("payment");
  useEffect(() => {
    if (!returned) return;
    let stop = false;
    setChecking(true);
    (async () => {
      for (let i = 0; i < 15 && !stop; i++) {
        const p = await api<Payment>(`/billing/payments/${encodeURIComponent(returned)}`).catch(() => null);
        if (p && p.status !== "pending") { toast(p.status === "succeeded" ? b.paid : b.failed, p.status === "succeeded" ? "ok" : "err"); break; }
        if (i === 14) toast(b.pending);
        await new Promise((r) => setTimeout(r, 2000));
      }
      if (!stop) { setChecking(false); setParams(student ? { student } : {}, { replace: true }); load(); }
    })();
    return () => { stop = true; };
  }, [returned]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<BillingInfo>, ok: string) => {
    setBusy(true);
    try { setInfo(await fn()); toast(ok); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const checkout = async (plan: Plan, auto_renew: boolean) => {
    setBusy(true);
    try {
      const r = await api<{ url: string }>("/billing/checkout", { body: { plan: plan.id, auto_renew, student_id: student || null } });
      toast(b.redirecting);
      window.location.assign(r.url);
    } catch (e) { fail(e); setBusy(false); }
  };

  const sub = info?.subscription;
  const current = info?.plan.id;
  const paid = !!info && info.plan.price > 0;
  const statusLine = !sub || !paid ? b.freeLine
    : sub.status === "past_due" ? b.pastDue(date(sub.next_retry_at))
    : sub.auto_renew ? b.renewsOn(date(sub.current_period_end)) : b.endsOn(date(sub.current_period_end));

  return (
    <>
      <div className="page-head"><span className="eyebrow">{b.eyebrow}</span><h1>{b.title}</h1><p className="muted">{b.lead}</p></div>

      {parent && kids?.length === 0 && <section className="glass panel billing-current"><p>{b.parentNoChildren}</p><Link className="btn primary" to="/app/family">{t.family.add}</Link></section>}
      {parent && !!kids?.length && (
        <div className="row billing-student"><span className="muted">{b.forStudent}:</span>
          <div className="seg" role="radiogroup" aria-label={b.forStudent}>
            {kids.map((k) => <button key={k.id} role="radio" aria-checked={student === k.id} className={student === k.id ? "active" : ""} onClick={() => setStudent(k.id)}>{k.full_name || k.username}</button>)}
          </div>
        </div>
      )}
      {!parent && user!.role === "student" && !user!.parent_id && <p className="muted billing-note">{b.childAsk} <Link to="/app/family">{t.shell.family} →</Link></p>}

      {info && (!parent || student) && (
        <motion.section className={`glass panel billing-current${sub?.status === "past_due" ? " warn" : ""}`} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <div className="panel-top"><span className="panel-label mono">{b.current.toUpperCase()}</span>{checking && <span className="muted row"><RefreshCw size={13} className="spin" /> {b.checking}</span>}</div>
          <h2>{info.plan.name}</h2>
          <p className="muted">{statusLine}</p>
          {sub?.has_card && <p className="row card-line"><CreditCard size={15} /> {b.card(sub.card_brand.toUpperCase(), sub.card_last4)}</p>}
          {sub && paid && (
            <div className="row">
              {sub.auto_renew
                ? <button className="btn sm ghost" disabled={busy} onClick={() => act(() => api(`/billing/cancel${qs}`, { method: "POST" }), b.canceled)}>{b.cancel}</button>
                : sub.has_card && <button className="btn sm glass-btn" disabled={busy} onClick={() => act(() => api(`/billing/resume${qs}`, { method: "POST" }), b.resumed)}>{b.resume}</button>}
              {sub.has_card && <button className="btn sm ghost" disabled={busy} onClick={() => act(() => api(`/billing/card${qs}`, { method: "DELETE" }), b.cardRemoved)}>{b.removeCard}</button>}
            </div>
          )}
        </motion.section>
      )}

      {info && !info.enabled && <p className="muted billing-note">{b.disabled}</p>}
      <PlanCards plans={plans} current={current} action={(p) => {
        if (p.price === 0 || !info?.enabled || (parent && !student)) return null;
        const subscribed = current === p.id && sub?.auto_renew;
        return <>
          {!subscribed && <button className="btn primary sm" disabled={busy} onClick={() => checkout(p, true)}>{b.subscribe}</button>}
          <button className="btn sm glass-btn" disabled={busy} onClick={() => checkout(p, false)}>{current === p.id ? b.extend : b.payMonth}</button>
        </>;
      }} />
      {info?.enabled && <p className="muted billing-note">{b.autoNote} {b.oneTimeNote}</p>}

      <section className="glass panel billing-history">
        <div className="panel-top"><h2>{b.history}</h2></div>
        <div className="table-wrap">
          <table className="admin-table">
            <thead><tr><th>{b.colDate}</th>{parent && <th>{b.colStudent}</th>}<th>{b.colPlan}</th><th>{b.colType}</th><th>{b.colAmount}</th><th>{b.colStatus}</th></tr></thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{date(p.paid_at ?? p.created_at)}{p.period_end && <small>{b.until(date(p.period_end))}</small>}</td>
                  {parent && <td>{(() => { const k = kids?.find((x) => x.id === p.user_id); return k ? k.full_name || k.username : "—"; })()}</td>}
                  <td>{plans.find((x) => x.id === p.plan)?.name ?? p.plan}</td>
                  <td>{b.kinds[p.kind] ?? p.kind}{p.card_last4 && <small>•••• {p.card_last4}</small>}</td>
                  <td>{money(p.amount, p.currency)}</td>
                  <td><span className={`badge ${BADGE[p.status] ?? ""}`}>{b.statuses[p.status] ?? p.status}</span></td>
                </tr>
              ))}
              {!payments.length && <tr><td colSpan={parent ? 6 : 5} className="muted empty">{b.noPayments}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
