import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, CalendarClock, CheckCircle2, Loader2, PartyPopper, Play, RotateCcw, SkipForward, Sparkles, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api";
import { MathText } from "../components/MathText";
import { ReportTask } from "../components/ReportTask";
import { ExplainBox, Solution, TaskView } from "../components/TaskView";
import { useI18n } from "../i18n";
import { useSubjects, type AnswerResult, type Mistake, type Mistakes as MistakesT, type ReviewNext } from "../learn";
import { useToast } from "../toast";

const short = (s: string, n = 180) => (s.length > n ? s.slice(0, n) + "…" : s);
const daysUntil = (iso: string) => Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);

export default function Mistakes() {
  const { t } = useI18n();
  const m = t.mistakes;
  const toast = useToast();
  const subjects = useSubjects();
  const [subject, setSubject] = useState("");
  const [status, setStatus] = useState<"open" | "resolved">("open");
  const [data, setData] = useState<MistakesT | null>(null);
  const [session, setSession] = useState(false);
  useEffect(() => { if (subjects?.length && !subject) setSubject(subjects[0].id); }, [subjects, subject]);
  const load = useCallback(() => {
    if (!subject) return;
    api<MistakesT>(`/mistakes?subject=${subject}&status=${status}`).then(setData)
      .catch((e) => toast(e instanceof ApiError ? e.message : t.common.error, "err"));
  }, [subject, status, toast, t.common.error]);
  useEffect(() => { load(); }, [load]);

  if (session) return <ReviewSession subject={subject} onClose={() => { setSession(false); load(); }} />;
  const s = data?.summary;
  return (
    <>
      <motion.div className="page-head" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
        <h1>{t.titles.mistakes}</h1>
        <p className="muted">{m.lead}</p>
      </motion.div>
      {subjects && subjects.length > 1 && (
        <div className="seg mistakes-subjects" role="tablist">
          {subjects.map((x) => <button key={x.id} role="tab" aria-selected={x.id === subject} className={x.id === subject ? "active" : ""} onClick={() => setSubject(x.id)}>{x.name}</button>)}
        </div>
      )}
      <div className="learn-stats mistakes-stats">
        {([[m.due, s?.due, CalendarClock], [m.open, s?.open, RotateCcw], [m.resolved, s?.resolved, CheckCircle2]] as const).map(([label, value, Icon], i) => (
          <motion.div className="glass stat" key={label} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
            <span className="panel-label mono row"><Icon size={13} /> {label.toUpperCase()}</span><b>{value ?? "—"}</b>
          </motion.div>
        ))}
      </div>
      <div className="row mistakes-actions">
        <button className="btn primary" disabled={!s?.open} onClick={() => setSession(true)}><Play size={15} /> {m.start}</button>
        <div className="seg" role="tablist">
          {(["open", "resolved"] as const).map((k) => <button key={k} role="tab" aria-selected={status === k} className={status === k ? "active" : ""} onClick={() => setStatus(k)}>{k === "open" ? m.tabOpen : m.tabResolved}</button>)}
        </div>
      </div>
      {!!data?.skills.length && status === "open" && (
        <section className="glass panel">
          <span className="panel-label mono">{m.skills.toUpperCase()}</span>
          <div className="skill-chips">{data.skills.map((x) => <span key={x.skill} className="chip">{x.skill} <b>{x.open}</b></span>)}</div>
        </section>
      )}
      <section className="mistake-list">
        {data?.items.map((x, i) => <MistakeRow key={x.id} x={x} i={i} />)}
        {data && !data.items.length && <p className="muted glass panel">{status === "open" ? m.empty : m.emptyResolved}</p>}
      </section>
    </>
  );
}

function MistakeRow({ x, i }: { x: Mistake; i: number }) {
  const { t } = useI18n();
  const m = t.mistakes;
  const d = daysUntil(x.next_review_at);
  return (
    <motion.article className="glass mistake-row" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 10) * 0.03 }}>
      <div className="mistake-text"><MathText text={short(x.task.text)} /></div>
      <div className="mistake-meta">
        {x.task.topic && <span className="muted">{x.task.topic}</span>}
        {x.skills.slice(0, 3).map((s) => <span key={s} className="chip sm">{s}</span>)}
      </div>
      {x.error_note && <p className="mistake-note"><b>{m.error}:</b> <MathText text={x.error_note} /></p>}
      <div className="mistake-foot">
        <span className="streak-dots" title={m.progress(x.correct_streak, x.need)}>
          {Array.from({ length: x.need }, (_, k) => <i key={k} className={k < x.correct_streak ? "on" : ""} />)}
        </span>
        <small className="muted">{m.progress(x.correct_streak, x.need)} · {m.wrongCount(x.wrong_count)}</small>
        <small className={`badge${x.status === "resolved" ? " ok" : d <= 0 ? " accent" : ""}`}>
          {x.status === "resolved" ? m.resolvedAt(new Date(x.resolved_at!).toLocaleDateString("ru-RU")) : d <= 0 ? m.nextToday : m.nextIn(d)}
        </small>
      </div>
    </motion.article>
  );
}

function ReviewSession({ subject, onClose }: { subject: string; onClose: () => void }) {
  const { t } = useI18n();
  const m = t.mistakes;
  const l = t.learn;
  const toast = useToast();
  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : t.common.error, "err");
  const [cur, setCur] = useState<ReviewNext | null>(null);
  const [answer, setAnswer] = useState<string[]>([]);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [stat, setStat] = useState({ n: 0, ok: 0 });
  const prev = useRef("");

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const qs = new URLSearchParams({ subject, ...(prev.current && { exclude: prev.current }) });
      const r = await api<ReviewNext>(`/mistakes/next?${qs}`);
      setCur(r); setAnswer([]); setResult(null);
      if (r.task) prev.current = r.task.id;
    } catch (e) { fail(e); }
    finally { setBusy(false); }
  }, [subject]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const check = async () => {
    if (!cur?.task || !answer.length) return;
    setBusy(true);
    try {
      const r = await api<AnswerResult>("/trainer/answer", { body: { task_id: cur.task.id, answer, mode: "review" } });
      setResult(r); setStat((s) => ({ n: s.n + 1, ok: s.ok + (r.correct ? 1 : 0) }));
    } catch (e) { fail(e); }
    finally { setBusy(false); }
  };

  const generate = async () => {
    if (!cur?.mistake) return;
    setGenerating(true);
    try { const r = await api<ReviewNext>(`/mistakes/${cur.mistake.id}/generate`, { method: "POST" }); setCur(r); setAnswer([]); setResult(null); if (r.task) prev.current = r.task.id; }
    catch (e) { fail(e); }
    finally { setGenerating(false); }
  };

  const task = cur?.task;
  return (
    <>
      <div className="page-head trainer-head">
        <button className="back as-link" onClick={onClose}><ArrowLeft size={14} /> {m.back}</button>
        <h1>{t.titles.mistakes}</h1>
        {stat.n > 0 && <p className="muted">{m.session(stat.n, stat.ok)}</p>}
      </div>

      {!cur && <div className="splash small"><div className="spinner" /></div>}

      {cur && !task && !cur.mistake && (
        <section className="glass panel center-panel">
          <PartyPopper size={30} />
          <h2>{cur.left === 0 ? l.limitTitle : m.allDone}</h2>
          <p className="muted">{cur.left === 0 ? l.limitText : m.allDoneText}</p>
          {cur.left === 0 ? <Link className="btn primary" to="/app/billing">{t.dashboard.upgrade}</Link> : <button className="btn" onClick={onClose}>{m.back}</button>}
        </section>
      )}

      {cur && !task && cur.mistake && (
        <section className="glass panel center-panel">
          <Sparkles size={28} />
          <h2>{m.noAnalogs}</h2>
          <div className="mistake-origin"><MathText text={short(cur.mistake.task.text, 240)} /></div>
          {cur.mistake.error_note && <p className="mistake-note"><b>{m.error}:</b> <MathText text={cur.mistake.error_note} /></p>}
          <p className="muted">{cur.can_generate ? m.noAnalogsText : m.noAnalogsLater}</p>
          <div className="row">
            {cur.can_generate && <button className="btn primary" disabled={generating} onClick={generate}>
              {generating ? <><Loader2 size={15} className="spin" /> {m.generating}</> : <><Sparkles size={15} /> {m.generate}</>}
            </button>}
            <button className="btn ghost" disabled={generating} onClick={onClose}>{m.back}</button>
          </div>
        </section>
      )}

      <AnimatePresence mode="wait">
        {task && cur && (
          <motion.section key={task.id} className="glass panel trainer-card" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.2 }}>
            <div className="pick-reason review">
              <RotateCcw size={14} /> <b>{cur.kind === "original" ? m.original : m.analog}</b>
              {cur.mistake?.error_note && <span className="muted">· {l.lastTime}: <MathText text={cur.mistake.error_note} /></span>}
            </div>
            <TaskView task={task} value={answer} onChange={result ? undefined : setAnswer} correct={result?.correct_answer} />
            {result && (
              <motion.div className={`verdict ${result.correct ? "ok" : "bad"}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
                {result.correct ? <CheckCircle2 size={20} /> : <XCircle size={20} />}
                <b>{result.correct ? l.correct : l.wrong}</b>
                {!result.correct && task.kind === "short" && <span>{l.rightAnswer}: {result.correct_answer.join(" / ")}</span>}
              </motion.div>
            )}
            {result?.mistake && <p className={`mistake-chip ${result.mistake}`}><RotateCcw size={13} /> {l.mistakeFeedback[result.mistake]}</p>}
            {result && <Solution text={result.solution} />}
            {result && <ExplainBox key={task.id} taskId={task.id} />}
            {result && <ReportTask key={`r${task.id}`} taskId={task.id} />}
            <div className="trainer-actions">
              {!result ? <>
                <button className="btn ghost" onClick={load} disabled={busy}><SkipForward size={15} /> {m.skip}</button>
                <button className="btn primary" onClick={check} disabled={busy || !answer.length}>{busy ? <Loader2 size={16} className="spin" /> : l.check}</button>
              </> : <button className="btn primary" onClick={load} disabled={busy}>{l.next} <ArrowRight size={16} /></button>}
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}
