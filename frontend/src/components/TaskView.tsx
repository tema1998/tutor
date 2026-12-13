import { Check, Loader2, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import type { Task } from "../learn";
import { useToast } from "../toast";
import { MathText } from "./MathText";

type Props = {
  task: Task;
  value: string[];
  onChange?: (v: string[]) => void;
  /** after checking: the right answer, to colour the options */
  correct?: string[];
  number?: number;
};

export function TaskView({ task, value, onChange, correct, number }: Props) {
  const { t } = useI18n();
  const l = t.learn;
  const locked = !onChange || !!correct;
  const toggle = (i: string) => {
    if (locked) return;
    if (task.kind === "single") onChange!([i]);
    else onChange!(value.includes(i) ? value.filter((x) => x !== i) : [...value, i].sort());
  };
  return (
    <div className="task-view">
      <div className="task-meta">
        {number != null && <span className="task-num mono">{task.part}{number}</span>}
        <span className="badge">{l.part(task.part)}</span>
        {task.topic && <span className="muted">{task.topic}</span>}
        <DifficultyMeter value={task.difficulty} />
        <span className="muted task-points">{l.points(task.points)}</span>
      </div>
      <div className="task-text"><MathText text={task.text} /></div>
      {task.image_url && <img className="task-img" src={task.image_url} alt="" loading="lazy" />}
      {task.kind === "short" ? (
        <div className="short-answer">
          <input value={value[0] ?? ""} onChange={(e) => onChange?.(e.target.value ? [e.target.value] : [])} disabled={locked}
            placeholder={l.shortPlaceholder} maxLength={100} inputMode="text" autoComplete="off"
            className={correct ? (value.length && correct.length && sameShort(value[0], correct) ? "ok" : "bad") : ""} />
          <small className="muted">{l.shortHint}</small>
        </div>
      ) : (
        <div className="options" role={task.kind === "single" ? "radiogroup" : "group"}>
          {task.kind === "multiple" && !locked && <small className="muted">{l.pickMany}</small>}
          {task.options.map((o, i) => {
            const k = String(i), picked = value.includes(k);
            const state = correct ? (correct.includes(k) ? "ok" : picked ? "bad" : "") : picked ? "picked" : "";
            return (
              <button type="button" key={k} className={`option ${state}`} onClick={() => toggle(k)} disabled={locked && !picked && !correct?.includes(k)}
                role={task.kind === "single" ? "radio" : "checkbox"} aria-checked={picked}>
                <span className="option-key mono">{i + 1}</span>
                <MathText text={o} />
                {state === "ok" && <Check size={16} className="option-icon" />}
                {state === "bad" && <X size={16} className="option-icon" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Difficulty scale: a green→red bar with a marker for 1 (easy) … 3 (hard). */
export function DifficultyMeter({ value }: { value: number }) {
  const { t } = useI18n();
  const v = Math.min(3, Math.max(1, value));
  return (
    <span className="diff-meter" role="img" aria-label={t.content.difficulties[v]} title={t.content.difficulties[v]}>
      <i style={{ left: `${((v * 2 - 1) / 6) * 100}%` }} />
    </span>
  );
}

const norm = (s: string) => s.trim().toLowerCase().replace(/ё/g, "е").replace(/,/g, ".").replace(/\s+/g, "");
function sameShort(given: string, correct: string[]) {
  const g = norm(given);
  return correct.some((c) => norm(c) === g || (g !== "" && !isNaN(+g) && !isNaN(+norm(c)) && Math.abs(+g - +norm(c)) < 1e-9));
}

export function Solution({ text }: { text: string }) {
  const { t } = useI18n();
  return (
    <div className="solution">
      <span className="panel-label mono">{t.learn.solution.toUpperCase()}</span>
      {text ? <MathText text={text} /> : <p className="muted">{t.learn.noSolution}</p>}
    </div>
  );
}

export function ExplainBox({ taskId }: { taskId: string }) {
  const { t } = useI18n();
  const l = t.learn;
  const toast = useToast();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ text: string; left: number | null; demo: boolean } | null>(null);
  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { setRes(await api(`/tasks/${taskId}/explain`, { body: { question: q } })); setQ(""); }
    catch (err) { toast(err instanceof ApiError ? err.message : t.common.error, "err"); }
    finally { setBusy(false); }
  };
  return (
    <form className="explain glass" onSubmit={ask}>
      <div className="panel-top"><span className="row"><Sparkles size={16} /> <b>{l.aiTitle}</b></span>{res?.left != null && <small className="muted">{l.aiLeft(res.left)}</small>}</div>
      {res && <div className="explain-text">{res.demo && <span className="badge">{l.explainDemo}</span>}<MathText text={res.text} /></div>}
      <div className="explain-ask">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={l.explainAsk} maxLength={1000} />
        <button className="btn sm primary" disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : res ? l.explainSend : l.explain}</button>
      </div>
    </form>
  );
}
