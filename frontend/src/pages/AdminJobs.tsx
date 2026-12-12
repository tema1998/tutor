import { ChevronLeft, ChevronRight, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

type Job = {
  id: string; queue: string; task: string; payload: Record<string, unknown>; status: string; attempts: number;
  max_attempts: number; run_at: string; created_at: string; finished_at: string | null; last_error: string;
};
type QueueStats = { queue: string; queued: number; running: number; done: number; failed: number };
type Stats = { queues: QueueStats[]; oldest_wait_seconds: number };

const PAGE = 15;
const BADGE: Record<string, string> = { failed: "bad", done: "ok", running: "accent" };

export default function AdminJobs({ onCount }: { onCount: (n: number) => void }) {
  const toast = useToast();
  const { t, locale } = useI18n();
  const a = t.admin;
  const [stats, setStats] = useState<Stats | null>(null);
  const [items, setItems] = useState<Job[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState("failed");
  const [queue, setQueue] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const when = (d: string | null) => d ? new Date(d).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";
  const wait = (s: number) => s < 60 ? `${s} ${a.units.s}` : s < 3600 ? `${Math.round(s / 60)} ${a.units.m}` : `${Math.round(s / 3600)} ${a.units.h}`;

  const errText = t.common.error;
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : errText, "err"), [toast, errText]);
  const load = useCallback(() => {
    api<Stats>("/admin/jobs/stats").then((s) => { setStats(s); onCount(s.queues.reduce((a, q) => a + q.failed, 0)); }).catch(fail);
    api<{ items: Job[]; total: number }>(`/admin/jobs?status=${status}&queue=${encodeURIComponent(queue)}&limit=${PAGE}&offset=${page * PAGE}`)
      .then((r) => { setItems(r.items); setTotal(r.total); }).catch(fail);
  }, [status, queue, page, fail, onCount]);
  useEffect(() => { load(); }, [load]);

  const act = async (j: Job, method: "POST" | "DELETE", ok: string) => {
    try { await api(`/admin/jobs/${j.id}${method === "POST" ? "/retry" : ""}`, { method }); toast(ok); load(); } catch (e) { fail(e); }
  };
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <>
      {stats && (
        <div className="admin-stats">
          <div className="glass stat"><span className="panel-label mono">{a.waiting}</span><b>{wait(stats.oldest_wait_seconds)}</b></div>
          {stats.queues.map((q) => (
            <button key={q.queue} className={`glass stat job-queue ${queue === q.queue ? "active" : ""}`} onClick={() => { setQueue(queue === q.queue ? "" : q.queue); setPage(0); }}>
              <span className="panel-label mono">{q.queue.toUpperCase()}</span>
              <b>{q.queued + q.running}</b>
              <small className="muted mono">{a.queueDone(q.done)}{q.failed > 0 && <span className="danger">{a.queueFailed(q.failed)}</span>}</small>
            </button>
          ))}
        </div>
      )}
      <section className="glass panel admin-feedback">
        <div className="panel-top">
          <h2>{a.jobs}{queue && <span className="muted"> · {queue}</span>} <span className="muted">· {total}</span></h2>
          <div className="row">
            <div className="seg" role="tablist">
              {Object.entries(a.jobStatuses).map(([k, v]) => <button key={k} role="tab" aria-selected={status === k} className={status === k ? "active" : ""} onClick={() => { setStatus(k); setPage(0); }}>{v}</button>)}
            </div>
            <button className="icon-btn" aria-label={t.common.refresh} title={t.common.refresh} onClick={load}><RefreshCw size={16} /></button>
          </div>
        </div>
        {items.map((j) => (
          <article className="fb" key={j.id}>
            <header>
              <span className={`badge ${BADGE[j.status] ?? ""}`}>{a.jobStatuses[j.status] ?? j.status}</span>
              <b className="mono">{j.task}</b>
              <small className="muted">{j.queue} · {a.attempt(j.attempts, j.max_attempts)} · {a.jobCreated(when(j.created_at))}{j.status === "queued" && ` · ${a.jobRunAt(when(j.run_at))}`}{j.finished_at && ` · ${a.jobFinished(when(j.finished_at))}`}</small>
            </header>
            <p className="mono job-payload">{JSON.stringify(j.payload)}</p>
            {j.last_error && (open === j.id
              ? <pre className="job-error" onClick={() => setOpen(null)}>{j.last_error}</pre>
              : <button className="btn sm ghost" onClick={() => setOpen(j.id)}>{a.showError}</button>)}
            <div className="row fb-actions">
              {(j.status === "failed" || j.status === "queued") && <button className="btn sm primary" onClick={() => act(j, "POST", a.requeued)}><RotateCcw size={15} /> {j.status === "failed" ? a.retry : a.runNow}</button>}
              <span className="grow" />
              {j.status !== "running" && <button className="icon-btn" aria-label={t.common.delete} title={t.common.delete} onClick={() => act(j, "DELETE", a.jobDeleted)}><Trash2 size={16} /></button>}
            </div>
          </article>
        ))}
        {!items.length && <p className="muted empty">{t.common.empty}</p>}
        <div className="pager">
          <button className="icon-btn" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={t.common.back}><ChevronLeft size={17} /></button>
          <span className="mono">{page + 1} / {pages}</span>
          <button className="icon-btn" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label={t.common.forward}><ChevronRight size={17} /></button>
        </div>
      </section>
    </>
  );
}
