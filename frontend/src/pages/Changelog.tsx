import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronLeft, ChevronRight, Megaphone, Newspaper, PenLine, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { Field } from "../components/bits";
import { useI18n } from "../i18n";
import { useInbox, type ChangelogEntry } from "../inbox";
import { useToast } from "../toast";

const PAGE = 10;
const TAGS = ["new", "improved", "fixed"] as const;

type List = { items: ChangelogEntry[]; total: number };

export default function Changelog() {
  const { user } = useAuth();
  const { t, locale } = useI18n();
  const w = t.changelog;
  const c = t.common;
  const toast = useToast();
  const { zeroChangelog } = useInbox();
  const [items, setItems] = useState<ChangelogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [composing, setComposing] = useState(false);
  const [form, setForm] = useState({ tag: "new", title_ru: "", title_en: "", body_ru: "", body_en: "" });
  const [notify, setNotify] = useState(true);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : c.error, "err"), [toast, c.error]);
  const markedSeen = useRef(false);

  const load = useCallback(
    () => api<List>(`/changelog?limit=${PAGE}&offset=${page * PAGE}`)
      .then((r) => { setItems(r.items); setTotal(r.total); }).catch(fail),
    [page, fail],
  );

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (markedSeen.current) return;
    markedSeen.current = true;
    api("/changelog/seen", { method: "POST", body: {} }).then(zeroChangelog).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const publish = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/admin/changelog", { body: { ...form, notify } });
      toast(w.publishedToast);
      setComposing(false);
      setForm({ tag: "new", title_ru: "", title_en: "", body_ru: "", body_en: "" });
      setPage(0);
      load();
    } catch (err) { fail(err); }
  };

  const remove = async (id: string) => {
    try {
      await api(`/admin/changelog/${id}`, { method: "DELETE" });
      toast(w.deletedToast);
      setConfirmId(null);
      load();
    } catch (e) { fail(e); }
  };

  const fmt = (d: string) =>
    new Date(d).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
  const pages = Math.max(1, Math.ceil(total / PAGE));

  return (
    <>
      <div className="page-head changelog-head">
        <div><span className="eyebrow">{w.eyebrow}</span><h1>{w.title}</h1><p className="muted">{w.lead}</p></div>
        {user!.is_admin && (
          <button className="btn" onClick={() => setComposing(!composing)}>
            {composing ? <X size={15} /> : <PenLine size={15} />} {composing ? c.cancel : w.publish}
          </button>
        )}
      </div>

      <AnimatePresence>
        {composing && (
          <motion.form className="glass panel changelog-form" onSubmit={publish}
            initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
            <span className="panel-label mono">{w.formLabel}</span>
            <div className="seg" role="radiogroup" aria-label={w.tagLabel}>
              {TAGS.map((tag) => (
                <button type="button" key={tag} role="radio" aria-checked={form.tag === tag}
                  className={form.tag === tag ? "active" : ""} onClick={() => setForm({ ...form, tag })}>
                  {w.tags[tag]}
                </button>
              ))}
            </div>
            <div className="cols changelog-cols">
              <div>
                <Field label={w.titleRu} required maxLength={200} value={form.title_ru}
                  onChange={(e) => setForm({ ...form, title_ru: e.target.value })} />
                <textarea className="changelog-text" rows={3} maxLength={5000} value={form.body_ru}
                  onChange={(e) => setForm({ ...form, body_ru: e.target.value })} placeholder={w.bodyRu} />
              </div>
              <div>
                <Field label={w.titleEn} maxLength={200} value={form.title_en}
                  onChange={(e) => setForm({ ...form, title_en: e.target.value })} />
                <textarea className="changelog-text" rows={3} maxLength={5000} value={form.body_en}
                  onChange={(e) => setForm({ ...form, body_en: e.target.value })} placeholder={w.bodyEn} />
              </div>
            </div>
            <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
              <span>{w.notify}</span></label>
            <button className="btn primary" disabled={!form.title_ru.trim()}><Megaphone size={15} /> {w.publishNow}</button>
          </motion.form>
        )}
      </AnimatePresence>

      <section className="changelog-timeline" aria-label={w.title}>
        {items.map((e, i) => (
          <motion.article key={e.id} className={"changelog-entry glass" + (e.unread ? " unread" : "")}
            initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 6) * 0.05 }}>
            <div className="changelog-date">
              <span className={"badge accent changelog-tag " + e.tag}>{w.tags[e.tag as keyof typeof w.tags] ?? e.tag}</span>
              <time>{fmt(e.published_at)}</time>
              {e.unread && <span className="badge changelog-new"><Sparkles size={10} /> {w.new}</span>}
            </div>
            <h3>{e.title}</h3>
            {e.body && <p className="muted">{e.body}</p>}
            {user!.is_admin && (
              <span className="changelog-admin">
                {confirmId === e.id ? (
                  <span className="row">
                    <button className="btn sm danger-btn" onClick={() => remove(e.id)}>{c.delete}</button>
                    <button className="btn sm ghost" onClick={() => setConfirmId(null)}>{c.cancel}</button>
                  </span>
                ) : (
                  <button className="icon-btn sm-btn" onClick={() => setConfirmId(e.id)} aria-label={c.delete} title={c.delete}>
                    <Trash2 size={14} />
                  </button>
                )}
              </span>
            )}
          </motion.article>
        ))}
        {!items.length && (
          <div className="glass panel changelog-empty">
            <Newspaper size={26} />
            <h3>{w.emptyTitle}</h3>
            <p className="muted">{w.emptyText}</p>
          </div>
        )}
      </section>

      {pages > 1 && (
        <div className="pager">
          <button className="icon-btn" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={c.back}><ChevronLeft size={17} /></button>
          <span className="mono">{page + 1} / {pages}</span>
          <button className="icon-btn" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label={c.forward}><ChevronRight size={17} /></button>
        </div>
      )}
      <div className="changelog-foot muted"><Check size={13} /> {w.seen}</div>
    </>
  );
}
