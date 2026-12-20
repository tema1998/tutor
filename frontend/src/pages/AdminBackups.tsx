import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

type Schedule = { enabled: boolean; frequency: "daily" | "weekly"; weekdays: number[]; time: string; next_run_at?: string | null };
type Run = {
  id: string; source: "manual" | "scheduled"; status: "queued" | "running" | "succeeded" | "failed";
  requested_at: string; scheduled_for: string | null; started_at: string | null; finished_at: string | null;
  object_key: string | null; size_bytes: number | null; error: string | null;
};
type Overview = { available: boolean; schedule: Schedule; items: Run[]; total: number; active: boolean; last_attempt: Run | null; last_success: Run | null };
const PAGE = 20;

export default function AdminBackups() {
  const { t, locale } = useI18n();
  const b = t.backups;
  const toast = useToast();
  const [data, setData] = useState<Overview | null>(null);
  const [draft, setDraft] = useState<Schedule | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t.common.error, "err"), [toast, t.common.error]);
  const load = useCallback(async () => {
    try {
      const result = await api<Overview>(`/admin/backups?limit=${PAGE}&offset=${page * PAGE}`);
      setData(result); setDraft((current) => current ?? result.schedule);
    } catch (e) { fail(e); }
  }, [page, fail]);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 10000); return () => window.clearInterval(timer); }, [load]);
  const when = (value?: string | null) => value ? new Date(value).toLocaleString(locale, { timeZone: "Europe/Minsk", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : b.never;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    try {
      const schedule = await api<Schedule>("/admin/backups/schedule", { method: "PUT", body: draft });
      setDraft(schedule); toast(b.saved); await load();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const run = async () => {
    setBusy(true);
    try { await api("/admin/backups/run", { method: "POST" }); toast(b.queued); await load(); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  if (!data || !draft) return <div className="panel"><button className="btn ghost" onClick={() => void load()}>{t.common.refresh}</button></div>;
  return <>
    <p className="muted">{b.lead}</p>
    {!data.available && <p role="alert" className="form-error">{b.unavailable}</p>}
    <div className="admin-stats">
      {[[b.lastAttempt, when(data.last_attempt?.started_at)], [b.lastSuccess, when(data.last_success?.finished_at)], [b.next, data.schedule.enabled ? when(data.schedule.next_run_at) : b.disabled]].map(([label, value]) => <div className="glass stat" key={label}><span className="panel-label">{label}</span><strong>{value}</strong></div>)}
    </div>
    <form className="glass panel" onSubmit={save}>
      <div className="panel-top"><h2>{b.schedule}</h2><button className="btn primary" type="button" disabled={busy || !data.available || data.active} onClick={() => void run()}>{b.run}</button></div>
      <fieldset disabled={busy} style={{ border: 0, padding: 0 }}>
        <label><input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} /> {b.enabled}</label>
        <div className="row" style={{ flexWrap: "wrap", marginTop: 16 }}>
          <label>{b.frequency} <select value={draft.frequency} onChange={(e) => setDraft({ ...draft, frequency: e.target.value as Schedule["frequency"] })}><option value="daily">{b.daily}</option><option value="weekly">{b.weekly}</option></select></label>
          <label>{b.time} <input type="time" required value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} /></label>
          {draft.frequency === "weekly" && <div className="row">{b.days.map((day, i) => <label key={day}><input type="checkbox" checked={draft.weekdays.includes(i + 1)} onChange={(e) => setDraft({ ...draft, weekdays: e.target.checked ? [...draft.weekdays, i + 1] : draft.weekdays.filter((d) => d !== i + 1) })} /> {day}</label>)}</div>}
          <button className="btn primary" disabled={draft.frequency === "weekly" && !draft.weekdays.length}>{t.common.save}</button>
        </div>
      </fieldset>
    </form>
    <section className="glass panel admin-feedback">
      <div className="panel-top"><h2>{b.history} · {data.total}</h2><button className="icon-btn" aria-label={t.common.refresh} onClick={() => void load()}><RefreshCw size={16} /></button></div>
      {data.items.map((item) => <article className="fb" key={item.id}>
        <header><span className={`badge ${item.status === "failed" ? "bad" : item.status === "succeeded" ? "ok" : "accent"}`}>{b.statuses[item.status]}</span><strong>{when(item.requested_at)}</strong><span className="muted">{b.sources[item.source]}</span></header>
        {item.scheduled_for && <p>{b.scheduledFor}: {when(item.scheduled_for)}</p>}
        <p className="muted">{b.started}: {when(item.started_at)} · {b.finished}: {when(item.finished_at)}{item.size_bytes !== null && ` · ${b.size(item.size_bytes)}`}</p>
        {item.object_key && <p className="mono" style={{ overflowWrap: "anywhere" }}>{item.object_key}</p>}
        {item.error && <p role="alert" className="form-error">{item.error}</p>}
      </article>)}
      {!data.items.length && <p className="muted empty">{t.common.empty}</p>}
      <div className="pager"><button className="icon-btn" disabled={!page} aria-label={t.common.back} onClick={() => setPage(page - 1)}><ChevronLeft size={17} /></button><span>{page + 1} / {Math.max(1, Math.ceil(data.total / PAGE))}</span><button className="icon-btn" disabled={(page + 1) * PAGE >= data.total} aria-label={t.common.forward} onClick={() => setPage(page + 1)}><ChevronRight size={17} /></button></div>
    </section>
  </>;
}
