import { ChevronLeft, ChevronRight, Mail, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

export type Feedback = { id: string; email: string; category: string; message: string; page: string; status: string; note: string; created_at: string };

const PAGE = 10;

export default function AdminFeedback({ onCount }: { onCount: (n: number) => void }) {
  const toast = useToast();
  const { t, locale } = useI18n();
  const a = t.admin, cats = t.feedback.categories;
  const [items, setItems] = useState<Feedback[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState("new");
  const [page, setPage] = useState(0);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const when = (d: string) => new Date(d).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const mailto = (f: Feedback) => {
    const quote = f.message.split("\n").map((l) => "> " + l).join("\n");
    return `mailto:${f.email}?subject=${encodeURIComponent(a.replySubject(cats[f.category] ?? t.feedback.title))}&body=${encodeURIComponent(`\n\n${quote}`)}`;
  };

  const errText = t.common.error;
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : errText, "err"), [toast, errText]);
  const load = useCallback(
    () => api<{ items: Feedback[]; total: number; new: number }>(`/admin/feedback?status=${status}&limit=${PAGE}&offset=${page * PAGE}`)
      .then((r) => { setItems(r.items); setTotal(r.total); onCount(r.new); setNotes(Object.fromEntries(r.items.map((i) => [i.id, i.note]))); })
      .catch(fail),
    [status, page, fail, onCount],
  );
  useEffect(() => { load(); }, [load]);

  const patch = async (id: string, body: { status?: string; note?: string }, ok?: string) => {
    try { await api(`/admin/feedback/${id}`, { method: "PATCH", body }); if (ok) toast(ok); load(); } catch (e) { fail(e); }
  };
  const remove = async (id: string) => {
    try { await api(`/admin/feedback/${id}`, { method: "DELETE" }); toast(a.fbDeleted); setConfirmId(null); load(); } catch (e) { fail(e); }
  };
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <section className="glass panel admin-feedback">
      <div className="panel-top">
        <h2>{a.feedback} <span className="muted">· {total}</span></h2>
        <div className="seg" role="tablist">
          {Object.entries(a.fbStatuses).map(([k, v]) => <button key={k} role="tab" aria-selected={status === k} className={status === k ? "active" : ""} onClick={() => { setStatus(k); setPage(0); }}>{v}</button>)}
        </div>
      </div>
      {items.map((f) => (
        <article className="fb" key={f.id}>
          <header>
            <span className={`badge ${f.category === "bug" ? "bad" : f.category === "idea" ? "accent" : ""}`}>{cats[f.category] ?? f.category}</span>
            <b>{f.email}</b>
            <small className="muted">{when(f.created_at)}{f.page && ` · ${f.page}`}</small>
          </header>
          <p>{f.message}</p>
          <textarea className="fb-note" placeholder={a.notePlaceholder} maxLength={2000} rows={2}
            value={notes[f.id] ?? ""} onChange={(e) => setNotes({ ...notes, [f.id]: e.target.value })}
            onBlur={() => (notes[f.id] ?? "") !== f.note && patch(f.id, { note: notes[f.id] ?? "" }, a.noteSaved)} />
          <div className="row fb-actions">
            <a className="btn sm primary" href={mailto(f)} onClick={() => f.status === "new" && patch(f.id, { status: "in_progress" })}><Mail size={15} /> {a.reply}</a>
            {f.status !== "done" && <button className="btn sm" onClick={() => patch(f.id, { status: "done" }, a.markedDone)}>{a.markDone}</button>}
            {f.status !== "new" && <button className="btn sm ghost" onClick={() => patch(f.id, { status: "new" })}>{a.reopen}</button>}
            <span className="grow" />
            {confirmId === f.id
              ? <span className="row"><button className="btn sm danger-btn" onClick={() => remove(f.id)}>{t.common.delete}</button><button className="btn sm ghost" onClick={() => setConfirmId(null)}>{t.common.cancel}</button></span>
              : <button className="icon-btn" aria-label={t.common.delete} title={t.common.delete} onClick={() => setConfirmId(f.id)}><Trash2 size={16} /></button>}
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
  );
}
