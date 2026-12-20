import { motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Search, Trash2, UserCheck, UserX } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import AdminContent from "./AdminContent";
import Changelog from "./Changelog";
import AdminFeedback from "./AdminFeedback";
import AdminJobs from "./AdminJobs";
import AdminBackups from "./AdminBackups";
import AdminMetrics from "./AdminMetrics";
import AdminQuotes from "./AdminQuotes";
import { useToast } from "../toast";

type AdminUser = {
  id: string; email: string | null; username: string | null; role: string; full_name: string; email_verified: boolean; is_active: boolean; is_admin: boolean;
  has_password: boolean; has_google: boolean; created_at: string; last_login_at: string | null;
};
type Stats = {
  total: number; verified: number; active: number; admins: number; new_7d: number; new_30d: number; active_7d: number;
  signups: { date: string; count: number }[];
};

const PAGE = 15;

export default function Admin() {
  const { t, locale } = useI18n();
  const a = t.admin;
  const toast = useToast();
  const [stats, setStats] = useState<Stats | null>(null);
  const [items, setItems] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [tab, setTab] = useState<"users" | "content" | "quotes" | "metrics" | "feedback" | "jobs" | "backups" | "changelog">("content");
  const [failedJobs, setFailedJobs] = useState(0);
  const [newFb, setNewFb] = useState(0);

  const fmt = (d: string | null) => d ? new Date(d).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }) : "—";
  const errText = t.common.error;
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : errText, "err"), [toast, errText]);
  const loadStats = useCallback(() => api<Stats>("/admin/stats").then(setStats).catch(fail), [fail]);
  const loadUsers = useCallback(
    () => api<{ items: AdminUser[]; total: number }>(`/admin/users?q=${encodeURIComponent(query)}&limit=${PAGE}&offset=${page * PAGE}`)
      .then((r) => { setItems(r.items); setTotal(r.total); }).catch(fail),
    [query, page, fail],
  );

  useEffect(() => { loadStats(); }, [loadStats]);
  useEffect(() => { api<{ new: number }>("/admin/feedback?limit=1").then((r) => setNewFb(r.new)).catch(() => {}); }, []);
  useEffect(() => { api<{ queues: { failed: number }[] }>("/admin/jobs/stats").then((r) => setFailedJobs(r.queues.reduce((a, q) => a + q.failed, 0))).catch(() => {}); }, []);
  useEffect(() => { loadUsers(); }, [loadUsers]);
  useEffect(() => { const t = setTimeout(() => { setPage(0); setQuery(q.trim()); }, 300); return () => clearTimeout(t); }, [q]);


  const patch = async (u: AdminUser, body: Partial<Pick<AdminUser, "is_active" | "is_admin">>, ok: string) => {
    try { await api(`/admin/users/${u.id}`, { method: "PATCH", body }); toast(ok); loadUsers(); loadStats(); } catch (e) { fail(e); }
  };
  const remove = async (u: AdminUser) => {
    try { await api(`/admin/users/${u.id}`, { method: "DELETE" }); toast(a.userDeleted); setConfirmId(null); loadUsers(); loadStats(); } catch (e) { fail(e); }
  };

  const max = Math.max(1, ...(stats?.signups.map((s) => s.count) ?? [1]));
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const cards: [string, number | string][] = stats ? [
    [a.total, stats.total], [a.verified, stats.verified], [a.active7, stats.active_7d],
    [a.new7, stats.new_7d], [a.new30, stats.new_30d], [a.admins, stats.admins],
  ] : [];

  return (
    <>
      <div className="page-head"><span className="eyebrow">{a.eyebrow}</span><h1>{a.title}</h1><p className="muted">{a.lead}</p></div>

      <div className="seg admin-tabs" role="tablist">
        <button role="tab" aria-selected={tab === "content"} className={tab === "content" ? "active" : ""} onClick={() => setTab("content")}>{a.content}</button>
        <button role="tab" aria-selected={tab === "users"} className={tab === "users" ? "active" : ""} onClick={() => setTab("users")}>{a.users}</button>
        <button role="tab" aria-selected={tab === "quotes"} className={tab === "quotes" ? "active" : ""} onClick={() => setTab("quotes")}>{a.quotes}</button>
        <button role="tab" aria-selected={tab === "metrics"} className={tab === "metrics" ? "active" : ""} onClick={() => setTab("metrics")}>{a.metricsTab}</button>
        <button role="tab" aria-selected={tab === "feedback"} className={tab === "feedback" ? "active" : ""} onClick={() => setTab("feedback")}>{a.feedback}{newFb > 0 && <span className="count">{newFb}</span>}</button>
        <button role="tab" aria-selected={tab === "jobs"} className={tab === "jobs" ? "active" : ""} onClick={() => setTab("jobs")}>{a.jobs}{failedJobs > 0 && <span className="count">{failedJobs}</span>}</button>
        <button role="tab" aria-selected={tab === "backups"} className={tab === "backups" ? "active" : ""} onClick={() => setTab("backups")}>{t.backups.title}</button>
        <button role="tab" aria-selected={tab === "changelog"} className={tab === "changelog" ? "active" : ""} onClick={() => setTab("changelog")}>{t.shell.changelog}</button>
      </div>

      {tab === "backups" ? <AdminBackups /> : tab === "changelog" ? <Changelog admin /> : tab === "content" ? <AdminContent /> : tab === "quotes" ? <AdminQuotes /> : tab === "metrics" ? <AdminMetrics /> : tab === "feedback" ? <AdminFeedback onCount={setNewFb} /> : tab === "jobs" ? <AdminJobs onCount={setFailedJobs} /> : <>
      <div className="admin-stats">
        {cards.map(([label, value], i) => (
          <motion.div className="glass stat" key={i} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
            <span className="panel-label mono">{label.toUpperCase()}</span><b>{value}</b>
          </motion.div>
        ))}
      </div>

      {stats && (
        <section className="glass panel admin-chart" aria-label={a.chart}>
          <div className="panel-top"><h2>{a.chart}</h2><span className="progress-count">{stats.signups.reduce((a, s) => a + s.count, 0)}</span></div>
          <div className="bars">
            {stats.signups.map((s) => (
              <div key={s.date} className="bar" title={`${fmt(s.date)}: ${s.count}`}>
                <span style={{ height: `${(s.count / max) * 100}%` }} className={s.count ? "on" : ""} />
                <small className="mono">{s.date.slice(8)}</small>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="glass panel admin-users">
        <div className="panel-top">
          <h2>{a.users} <span className="muted">· {total}</span></h2>
          <label className="admin-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={a.search} maxLength={100} aria-label={a.searchLabel} /></label>
        </div>
        <div className="table-wrap">
          <table className="admin-table">
            <thead><tr><th>{a.colUser}</th><th>{a.colStatus}</th><th>{a.colLogin}</th><th>{a.colCreated}</th><th>{a.colSeen}</th><th /></tr></thead>
            <tbody>
              {items.map((u) => {
                return (
                  <tr key={u.id} className={u.is_active ? "" : "off"}>
                    <td><b>{u.full_name || "—"}</b><small>{u.email ?? u.username} · {a.roles[u.role] ?? u.role}</small></td>
                    <td>
                      <span className="badges">
                        {u.is_admin && <span className="badge accent">admin</span>}
                        {!u.is_active ? <span className="badge bad">{a.badgeDisabled}</span> : u.email_verified ? <span className="badge ok">{a.badgeVerified}</span> : <span className="badge">{a.badgeUnverified}</span>}
                      </span>
                    </td>
                    <td>{[u.has_password && t.common.password, u.has_google && "Google"].filter(Boolean).join(" + ") || "—"}</td>
                    <td>{fmt(u.created_at)}</td>
                    <td>{fmt(u.last_login_at)}</td>
                    <td className="actions">
                      {confirmId === u.id ? (
                        <span className="row"><button className="btn sm danger-btn" onClick={() => remove(u)}>{t.common.delete}</button><button className="btn sm ghost" onClick={() => setConfirmId(null)}>{t.common.cancel}</button></span>
                      ) : (
                        <span className="row">
                          <button className="icon-btn" title={u.is_active ? a.disable : a.enable} aria-label={u.is_active ? a.disable : a.enable} onClick={() => patch(u, { is_active: !u.is_active }, u.is_active ? a.disabled : a.enabled)}>{u.is_active ? <UserX size={16} /> : <UserCheck size={16} />}</button>
                          <button className="icon-btn" title={t.common.delete} aria-label={t.common.delete} onClick={() => setConfirmId(u.id)}><Trash2 size={16} /></button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!items.length && <tr><td colSpan={6} className="muted empty">{a.nobody}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="pager">
          <button className="icon-btn" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={t.common.back}><ChevronLeft size={17} /></button>
          <span className="mono">{page + 1} / {pages}</span>
          <button className="icon-btn" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label={t.common.forward}><ChevronRight size={17} /></button>
        </div>
      </section>
      </>}
    </>
  );
}
