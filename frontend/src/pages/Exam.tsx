import { motion } from "framer-motion";
import { ArrowLeft, ArrowRight, CheckCircle2, Clock, Flag, Loader2, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { MathText } from "../components/MathText";
import { QuoteCard } from "../components/Quote";
import { ExplainBox, Solution, TaskView } from "../components/TaskView";
import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { showAnswer, type ExamSession } from "../learn";
import { useToast } from "../toast";

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
};

export default function Exam() {
  const { id } = useParams();
  const { user } = useAuth();
  const { t } = useI18n();
  const l = t.learn;
  const toast = useToast();
  const [s, setS] = useState<ExamSession | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [cur, setCur] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [skew, setSkew] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const pending = useRef<Record<string, string[]>>({});

  const apply = useCallback((x: ExamSession) => {
    setS(x); setAnswers(x.answers); setSkew(new Date(x.server_time).getTime() - Date.now());
  }, []);
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t.common.error, "err"), [toast, t.common.error]);

  useEffect(() => { api<ExamSession>(`/exams/sessions/${id}`).then(apply).catch(fail); }, [id, apply, fail]);
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);

  const flush = useCallback((taskId: string) => {
    clearTimeout(timers.current[taskId]);
    const v = pending.current[taskId];
    delete pending.current[taskId];
    return v === undefined ? Promise.resolve() : api(`/exams/sessions/${id}/answers`, { method: "PUT", body: { task_id: taskId, answer: v } });
  }, [id]);

  const finish = useCallback(async () => {
    setFinishing(true); setConfirm(false);
    try {
      await Promise.all(Object.keys(pending.current).map(flush)).catch(() => {}); apply(await api<ExamSession>(`/exams/sessions/${id}/finish`, { method: "POST" })); window.scrollTo({ top: 0 }); }
    catch (e) { fail(e); } finally { setFinishing(false); }
  }, [id, apply, fail, flush]);

  const remaining = s ? new Date(s.deadline).getTime() - (now + skew) : 0;
  const active = !!s && !s.finished_at;
  useEffect(() => {
    if (active && remaining <= 0 && !finishing) { toast(l.timeUp); finish(); }
  }, [active, remaining <= 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const own = user?.role === "student";
  const save = (taskId: string, v: string[]) => {
    setAnswers((a) => ({ ...a, [taskId]: v }));
    pending.current[taskId] = v;
    clearTimeout(timers.current[taskId]);
    timers.current[taskId] = setTimeout(() => {
      flush(taskId).catch((e) => {
        fail(e);
        if (e instanceof ApiError && e.status === 409) api<ExamSession>(`/exams/sessions/${id}`).then(apply).catch(() => {});
      });
    }, 500);
  };

  if (!s) return <div className="splash small"><div className="spinner" /></div>;
  const task = s.tasks[cur];
  const answeredCount = s.tasks.filter((x) => answers[x.id]?.length).length;
  const unanswered = s.tasks.length - answeredCount;
  const numbers = (() => { const c: Record<string, number> = {}; return s.tasks.map((x) => (c[x.part] = (c[x.part] ?? 0) + 1)); })();

  if (s.result) {
    const r = s.result;
    return (
      <>
        <div className="page-head">
          <Link to={`/app/subjects/${s.subject_id}`} className="back"><ArrowLeft size={14} /> {l.toSubject}</Link>
          <span className="eyebrow">{l.result.toUpperCase()}</span><h1>{s.title}</h1>
        </div>
        <div className="result-grid">
          <motion.section className="glass panel result-hero" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }}>
            <span className="panel-label mono">{l.score.toUpperCase()}</span>
            <div className="big-score">{r.score}<small>/100</small></div>
            <p>{l.correctOf(r.correct, r.total)} · {l.pointsOf(r.points, r.max_points)}</p>
            <small className="muted">{l.scoreNote}</small>
          </motion.section>
          <QuoteCard />
        </div>
        <h2 className="section-title">{l.review}</h2>
        <div className="review-list">
          {s.tasks.map((x, i) => {
            const rv = r.review[x.id];
            const mine = s.answers[x.id] ?? [];
            return (
              <details key={x.id} className={`glass review-item ${rv?.correct ? "ok" : "bad"}`}>
                <summary>
                  {rv?.correct ? <CheckCircle2 size={17} /> : <XCircle size={17} />}
                  <span className="mono">{x.part}{numbers[i]}</span>
                  <span className="review-snippet"><MathText text={x.text.slice(0, 90) + (x.text.length > 90 ? "…" : "")} /></span>
                </summary>
                <TaskView task={x} value={mine} correct={rv?.correct_answer ?? []} />
                <p className="muted">{l.yourAnswer}: {mine.length ? <MathText text={showAnswer(x, mine)} /> : l.noAnswer}</p>
                {rv && <Solution text={rv.solution} />}
                {own && mine.length > 0 && <ExplainBox taskId={x.id} />}
              </details>
            );
          })}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="exam-top glass">
        <div><b>{s.title}</b><small className="muted">{l.answered(answeredCount, s.tasks.length)}</small></div>
        <span className={`timer mono ${remaining < 5 * 60_000 ? "warn" : ""}`}><Clock size={15} /> {clock(remaining)}</span>
        <button className="btn sm primary" onClick={() => setConfirm(true)} disabled={finishing}>{finishing ? <Loader2 size={15} className="spin" /> : <Flag size={15} />} {l.finish}</button>
      </div>
      {confirm && (
        <div className="glass panel confirm-bar">
          <span>{l.finishConfirm(unanswered)}</span>
          <div className="row"><button className="btn sm primary" onClick={finish}>{l.finish}</button><button className="btn sm ghost" onClick={() => setConfirm(false)}>{t.common.cancel}</button></div>
        </div>
      )}
      <div className="exam-layout">
        <nav className="exam-nav glass" aria-label={l.review}>
          {s.tasks.map((x, i) => (
            <button key={x.id} className={`nav-cell ${i === cur ? "current" : ""} ${answers[x.id]?.length ? "done" : ""}`} onClick={() => setCur(i)}>
              {x.part}{numbers[i]}
            </button>
          ))}
        </nav>
        <motion.section key={task.id} className="glass panel trainer-card" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <TaskView task={task} number={numbers[cur]} value={answers[task.id] ?? []} onChange={(v) => save(task.id, v)} />
          <div className="trainer-actions">
            <button className="btn ghost" disabled={cur === 0} onClick={() => setCur(cur - 1)}><ArrowLeft size={15} /> {l.prev}</button>
            {cur < s.tasks.length - 1
              ? <button className="btn primary" onClick={() => setCur(cur + 1)}>{l.next} <ArrowRight size={15} /></button>
              : <button className="btn primary" onClick={() => setConfirm(true)}><Flag size={15} /> {l.finish}</button>}
          </div>
        </motion.section>
      </div>
    </>
  );
}
