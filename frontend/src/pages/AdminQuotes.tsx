import { Check, Plus, Quote as QuoteIcon, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

type QuoteA = { id: string; text: string; author: string; is_active: boolean; position: number; created_at: string };

export default function AdminQuotes() {
  const { t } = useI18n();
  const q = t.admin.quotesAdmin;
  const toast = useToast();
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t.common.error, "err"), [toast, t.common.error]);
  const [items, setItems] = useState<QuoteA[]>([]);
  const [text, setText] = useState("");
  const [author, setAuthor] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(() => api<QuoteA[]>("/admin/content/quotes").then(setItems).catch(fail), [fail]);
  useEffect(() => { load(); }, [load]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/admin/content/quotes", { body: { text: text.trim(), author: author.trim() } });
      setText(""); setAuthor(""); toast(q.added); load();
    } catch (err) { fail(err); }
  };
  const toggle = async (x: QuoteA) => {
    try {
      await api(`/admin/content/quotes/${x.id}`, { method: "PATCH", body: { is_active: !x.is_active } });
      toast(x.is_active ? q.deactivated : q.activated); load();
    } catch (e) { fail(e); }
  };
  const remove = async (x: QuoteA) => {
    try {
      await api(`/admin/content/quotes/${x.id}`, { method: "DELETE" });
      setConfirmId(null); toast(q.deleted); load();
    } catch (e) { fail(e); }
  };

  return (
    <section className="glass panel">
      <div className="panel-top"><h2>{q.title} <span className="muted">· {items.length}</span></h2></div>
      <form className="row quote-add" onSubmit={add}>
        <input className="select quote-add-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={q.textPh} maxLength={500} required />
        <input className="select quote-add-author" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder={q.authorPh} maxLength={120} />
        <button className="btn sm primary" type="submit" disabled={!text.trim()}><Plus size={15} /> {q.add}</button>
      </form>
      <div className="table-wrap">
        <table className="admin-table quote-table">
          <tbody>
            {items.map((x) => (
              <tr key={x.id} className={x.is_active ? "" : "off"}>
                <td><b><QuoteIcon size={12} /> {x.text}</b><small>{x.author || "—"}</small></td>
                <td><span className={`badge${x.is_active ? " ok" : ""}`}>{x.is_active ? q.active : q.inactive}</span></td>
                <td className="actions">
                  {confirmId === x.id ? (
                    <span className="row"><button className="btn sm danger-btn" onClick={() => remove(x)}>{t.common.delete}</button><button className="btn sm ghost" onClick={() => setConfirmId(null)}>{t.common.cancel}</button></span>
                  ) : (
                    <span className="row">
                      <button className="icon-btn" title={x.is_active ? q.deactivate : q.activate} aria-label={x.is_active ? q.deactivate : q.activate} onClick={() => toggle(x)}>{x.is_active ? <X size={16} /> : <Check size={16} />}</button>
                      <button className="icon-btn" title={t.common.delete} aria-label={t.common.delete} onClick={() => setConfirmId(x.id)}><Trash2 size={16} /></button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {!items.length && <tr><td colSpan={3} className="muted empty">{q.empty}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
