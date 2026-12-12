import { AnimatePresence, motion } from "framer-motion";
import { MessageSquarePlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

export default function FeedbackWidget() {
  const { t } = useI18n();
  const f = t.feedback;
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<string>("idea");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { pathname } = useLocation();

  useEffect(() => {
    const open = () => setOpen(true);
    window.addEventListener("nova:feedback", open);
    return () => window.removeEventListener("nova:feedback", open);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/me/feedback", { body: { category, message, page: pathname } });
      toast(f.thanks);
      setMessage(""); setOpen(false);
    } catch (err) { toast(err instanceof ApiError ? err.message : f.sendFailed, "err"); }
    setBusy(false);
  };

  return (
    <div className="feedback">
      <AnimatePresence>
        {open && (
          <motion.form className="glass feedback-card" onSubmit={submit} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} aria-label={f.title}>
            <div className="panel-top"><h2>{f.title}</h2><button type="button" className="icon-btn" aria-label={f.close} onClick={() => setOpen(false)}><X size={16} /></button></div>
            <div className="seg">{Object.entries(f.categories).map(([k, v]) => <button type="button" key={k} className={category === k ? "active" : ""} onClick={() => setCategory(k)}>{v}</button>)}</div>
            <textarea required minLength={3} maxLength={2000} rows={5} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={f.placeholder} aria-label={f.messageLabel} />
            <small className="muted">{f.replyNote}</small>
            <button className="btn primary block" disabled={busy || message.trim().length < 3}>{t.common.send}</button>
          </motion.form>
        )}
      </AnimatePresence>
      <button className="btn feedback-fab glass" onClick={() => setOpen(!open)} aria-expanded={open}><MessageSquarePlus size={16} /><span>{f.fab}</span></button>
    </div>
  );
}
