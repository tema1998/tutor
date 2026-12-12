import { motion } from "framer-motion";
import { BarChart3, Copy, CreditCard, KeyRound, Link2, Plus, Trash2, UserPlus, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { Field } from "../components/bits";
import type { Plan } from "../components/Plans";
import { QuoteCard } from "../components/Quote";
import { useI18n } from "../i18n";
import { pct } from "../learn";
import { useToast } from "../toast";

export type Child = {
  id: string; full_name: string; username: string | null; email: string | null; managed: boolean; created_at: string;
  last_active: string | null; plan: Plan; plan_until: string | null; week: number; accuracy: number | null;
};

export default function Family() {
  const { user } = useAuth();
  return user!.role === "parent" ? <ParentFamily /> : <StudentFamily />;
}

function ParentFamily() {
  const { t, locale } = useI18n();
  const f = t.family, c = t.common;
  const toast = useToast();
  const [kids, setKids] = useState<Child[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ full_name: "", username: "", password: "" });
  const [pwFor, setPwFor] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : c.error, "err"), [toast, c.error]);
  const load = useCallback(() => api<Child[]>("/family/children").then(setKids).catch(fail), [fail]);
  useEffect(() => { load(); }, [load]);
  const date = (d: string) => new Date(d).toLocaleDateString(locale, { day: "numeric", month: "long" });

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("/family/children", { body: form }); toast(f.created); setForm({ full_name: "", username: "", password: "" }); setAdding(false); load(); } catch (err) { fail(err); }
  };
  const changePw = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    try { await api(`/family/children/${id}`, { method: "PATCH", body: { password: pw } }); toast(f.passwordChanged); setPwFor(null); setPw(""); } catch (err) { fail(err); }
  };
  const remove = async (id: string) => {
    try { await api(`/family/children/${id}`, { method: "DELETE" }); toast(f.removed); setConfirmId(null); load(); } catch (err) { fail(err); }
  };

  return (
    <>
      <div className="page-head dashboard-head">
        <div><span className="eyebrow">{f.eyebrow}</span><h1>{f.parentTitle}</h1><p className="muted">{f.parentLead}</p></div>
        <button className="btn primary" onClick={() => setAdding(!adding)}>{adding ? <X size={15} /> : <Plus size={15} />} {adding ? c.cancel : f.add}</button>
      </div>

      {adding && (
        <motion.form className="glass panel family-form" onSubmit={add} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
          <span className="panel-label mono">{f.addTitle.toUpperCase()}</span>
          <p className="muted">{f.addHint}</p>
          <div className="form-grid">
            <Field label={f.name} required maxLength={120} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
            <Field label={f.login} required minLength={3} maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{2,39}" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="off" />
            <Field label={c.password} required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
          </div>
          <small className="muted">{c.passwordHint}</small>
          <button className="btn primary"><UserPlus size={15} /> {f.add}</button>
        </motion.form>
      )}

      <div className="dash-cols">
        <div className="children">
          {kids?.length === 0 && <section className="glass panel"><p className="muted">{f.none}</p><p className="muted">{f.linkHint}</p></section>}
          {kids?.map((k, i) => (
            <motion.article key={k.id} className="glass panel child-card" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
              <div className="panel-top">
                <div className="me"><span className="avatar">{(k.full_name || k.username || "?").slice(0, 2).toUpperCase()}</span>
                  <div><b>{k.full_name || k.username}</b><small>{k.username ?? k.email} · {k.managed ? f.managed : f.own}</small></div></div>
                <span className={`badge ${k.plan.price ? "accent" : ""}`}>{k.plan.name}{k.plan_until ? ` · ${f.until(date(k.plan_until))}` : ""}</span>
              </div>
              <p className="muted">{f.week(k.week)}{k.accuracy != null ? `, ${f.accuracy(pct(k.accuracy))}` : ""} · {k.last_active ? f.lastActive(date(k.last_active)) : f.never}</p>
              <div className="row">
                <Link className="btn sm" to={`/app/stats?student=${k.id}`}><BarChart3 size={14} /> {f.progress}</Link>
                <Link className="btn sm primary" to={`/app/billing?student=${k.id}`}><CreditCard size={14} /> {f.pay}</Link>
                {k.managed && <button className="btn sm ghost" onClick={() => setPwFor(pwFor === k.id ? null : k.id)}><KeyRound size={14} /> {f.changePassword}</button>}
                {confirmId === k.id
                  ? <span className="row"><span className="muted">{k.managed ? f.removeConfirm : f.unlinkConfirm}</span><button className="btn sm danger-btn" onClick={() => remove(k.id)}>{k.managed ? c.delete : f.unlink}</button><button className="btn sm ghost" onClick={() => setConfirmId(null)}>{c.cancel}</button></span>
                  : <button className="icon-btn" onClick={() => setConfirmId(k.id)} aria-label={k.managed ? f.remove : f.unlink} title={k.managed ? f.remove : f.unlink}>{k.managed ? <Trash2 size={15} /> : <Link2 size={15} />}</button>}
              </div>
              {pwFor === k.id && (
                <form className="row inline-form" onSubmit={(e) => changePw(e, k.id)}>
                  <Field label={c.newPassword} type="password" required minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
                  <button className="btn sm primary">{c.save}</button>
                </form>
              )}
            </motion.article>
          ))}
        </div>
        <aside className="dash-side"><QuoteCard /></aside>
      </div>
    </>
  );
}

function StudentFamily() {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const f = t.family;
  const toast = useToast();
  const [parent, setParent] = useState<{ full_name: string; email: string | null } | null | undefined>(undefined);
  const [invite, setInvite] = useState<{ url: string; expires_at: string } | null>(null);
  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : t.common.error, "err");
  useEffect(() => { api<{ full_name: string; email: string | null } | null>("/family/parent").then(setParent).catch(() => setParent(null)); }, []);

  const make = async () => { try { setInvite(await api("/family/invite", { method: "POST" })); } catch (e) { fail(e); } };
  const copy = async () => { await navigator.clipboard.writeText(invite!.url).catch(() => {}); toast(t.common.copied); };
  const leave = async () => { try { await api("/family/parent", { method: "DELETE" }); setParent(null); } catch (e) { fail(e); } };

  return (
    <>
      <div className="page-head"><span className="eyebrow">{f.eyebrow}</span><h1>{f.studentTitle}</h1><p className="muted">{f.studentLead}</p></div>
      <div className="dash-cols">
        <section className="glass panel">
          {parent ? <>
            <h3>{f.parentLinked(parent.full_name || parent.email || "")}</h3>
            {user!.email && <button className="btn sm ghost" onClick={leave}>{f.leave}</button>}
          </> : parent === null && <>
            <p className="muted">{f.parentNone}</p>
            <span className="panel-label mono">{f.inviteTitle.toUpperCase()}</span>
            <p>{f.inviteText}</p>
            {invite ? (
              <div className="invite-box">
                <input readOnly value={invite.url} onFocus={(e) => e.target.select()} />
                <button className="btn sm primary" onClick={copy}><Copy size={14} /> {t.common.copy}</button>
                <small className="muted">{f.until(new Date(invite.expires_at).toLocaleDateString(locale, { day: "numeric", month: "long" }))}</small>
              </div>
            ) : <button className="btn primary" onClick={make}><Link2 size={15} /> {f.inviteMake}</button>}
          </>}
        </section>
        <aside className="dash-side"><QuoteCard /></aside>
      </div>
    </>
  );
}
