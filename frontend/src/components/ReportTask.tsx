import { Flag, Loader2 } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

const REASONS = ["answer", "condition", "image", "solution", "other"] as const;

/** «Ошибка в задаче»: a small inline form that sends a report to the admin queue. */
export function ReportTask({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const l = t.learn;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<(typeof REASONS)[number]>("answer");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/tasks/${taskId}/report`, { body: { reason, message } });
      toast(l.reportThanks); setSent(true); setOpen(false);
    } catch (err) { toast(err instanceof ApiError ? err.message : t.common.error, "err"); }
    finally { setBusy(false); }
  };

  if (!open) return (
    <button type="button" className="btn sm ghost report-btn" disabled={sent} onClick={() => setOpen(true)}>
      <Flag size={14} /> {sent ? l.reportThanks : l.report}
    </button>
  );
  return (
    <form className="report-form glass" onSubmit={send}>
      <b>{l.reportTitle}</b>
      <div className="report-reasons">
        {REASONS.map((r) => (
          <label key={r} className="check"><input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} /><span>{l.reportReasons[r]}</span></label>
        ))}
      </div>
      <textarea className="text-area" rows={2} maxLength={1000} value={message} placeholder={l.reportPlaceholder} onChange={(e) => setMessage(e.target.value)} />
      <div className="row">
        <button className="btn sm primary" disabled={busy}>{busy ? <Loader2 size={14} className="spin" /> : l.reportSend}</button>
        <button type="button" className="btn sm ghost" onClick={() => setOpen(false)}>{t.common.cancel}</button>
      </div>
    </form>
  );
}
