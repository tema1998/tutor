import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, CheckCircle2, Coffee, Loader2, RotateCcw, SkipForward, Target, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { QuoteCard } from "../components/Quote";
import { MathText } from "../components/MathText";
import { ReportTask } from "../components/ReportTask";
import { ExplainBox, Solution, TaskView } from "../components/TaskView";
import { useI18n } from "../i18n";
import { useSubjects, type AnswerResult as Result, type Task } from "../learn";
import { useToast } from "../toast";

export default function Trainer() {
  const { subject = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const topic = params.get("topic") ?? "";
  const { t } = useI18n();
  const l = t.learn;
  const toast = useToast();
  const subjects = useSubjects();
  const subj = subjects?.find((s) => s.id === subject);
  const [task, setTask] = useState<Task | null | undefined>(undefined);
  const [left, setLeft] = useState<number | null>(null);
  const [answer, setAnswer] = useState<string[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState({ n: 0, ok: 0 });
  const [why, setWhy] = useState({ reason: "", note: "" });
  const prev = useRef("");

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const qs = new URLSearchParams({ subject, ...(topic && { topic }), ...(prev.current && { exclude: prev.current }) });
      const r = await api<{ task: Task | null; left: number | null; reason: string; note: string }>(`/trainer/next?${qs}`);
      setTask(r.task); setLeft(r.left); setAnswer([]); setResult(null); setWhy({ reason: r.reason, note: r.note });
      if (r.task) prev.current = r.task.id;
    } catch (e) { toast(e instanceof ApiError ? e.message : t.common.error, "err"); setTask(null); }
    finally { setBusy(false); }
  }, [subject, topic, toast, t.common.error]);

  useEffect(() => { prev.current = ""; load(); }, [load]);

  const check = async () => {
    if (!task || !answer.length) return;
    setBusy(true);
    try {
      const r = await api<Result>("/trainer/answer", { body: { task_id: task.id, answer } });
      setResult(r); setLeft(r.left);
      setSession((s) => ({ n: s.n + 1, ok: s.ok + (r.correct ? 1 : 0) }));
    } catch (e) { toast(e instanceof ApiError ? e.message : t.common.error, "err"); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.ctrlKey || e.metaKey || busy) return;
      if (result) { e.preventDefault(); load(); } else if (answer.length && task) { e.preventDefault(); check(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const outOfQuota = task === null && left === 0;
  return (
    <>
      <div className="page-head trainer-head">
        <Link to={`/app/subjects/${subject}`} className="back"><ArrowLeft size={14} /> {subj?.name ?? l.toSubject}</Link>
        <div className="trainer-bar">
          <h1>{t.titles.train}</h1>
          <select className="select" value={topic} onChange={(e) => setParams(e.target.value ? { topic: e.target.value } : {})} aria-label={l.topics}>
            <option value="">{l.allTopics}</option>
            {subj?.topics.filter((tp) => tp.tasks).map((tp) => <option key={tp.id} value={tp.id}>{tp.title}</option>)}
          </select>
        </div>
        <p className="muted">{session.n > 0 && l.session(session.n, session.ok)}{session.n > 0 && left != null && " · "}{left != null && l.left(left)}</p>
      </div>

      {task === undefined && <div className="splash small"><div className="spinner" /></div>}

      {task === null && (
        <div className="trainer-empty">
          <section className="glass panel center-panel">
            <Coffee size={30} />
            <h2>{outOfQuota ? l.limitTitle : l.emptyTitle}</h2>
            <p className="muted">{outOfQuota ? l.limitText : l.emptyText}</p>
            {outOfQuota ? <Link className="btn primary" to="/app/billing">{t.dashboard.upgrade}</Link> : <Link className="btn" to={`/app/subjects/${subject}`}>{l.toSubject}</Link>}
          </section>
          <QuoteCard />
        </div>
      )}

      <AnimatePresence mode="wait">
        {task && (
          <motion.section key={task.id} className="glass panel trainer-card" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.2 }}>
            {l.reason[why.reason] && (
              <div className={`pick-reason ${why.reason}`}>
                {why.reason === "review" ? <RotateCcw size={14} /> : <Target size={14} />} <b>{l.reason[why.reason]}</b>
                {why.note && <span className="muted">· {l.lastTime}: <MathText text={why.note} /></span>}
              </div>
            )}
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
                <button className="btn ghost" onClick={load} disabled={busy}><SkipForward size={15} /> {l.skip}</button>
                <button className="btn primary" onClick={check} disabled={busy || !answer.length}>{busy ? <Loader2 size={16} className="spin" /> : l.check}</button>
              </> : <button className="btn primary" onClick={load} disabled={busy}>{l.next} <ArrowRight size={16} /></button>}
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}
