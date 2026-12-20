import { motion } from "framer-motion";
import { ArrowLeft, ArrowUpRight, BookOpen, Clock, ListChecks, Play, Shuffle } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { groupedTopics, pct, useSubjects, type ExamHistory, type ExamSession, type Stats, type Variant } from "../learn";
import { useToast } from "../toast";

const STATUS_BADGE: Record<string, string> = { weak: "bad", medium: "accent", strong: "ok", new: "" };

export default function SubjectPage() {
  const { id } = useParams();
  const { t, locale } = useI18n();
  const l = t.learn;
  const toast = useToast();
  const nav = useNavigate();
  const subjects = useSubjects();
  const [stats, setStats] = useState<Stats | null>(null);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [history, setHistory] = useState<ExamHistory[]>([]);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    api<Stats>("/stats").then(setStats).catch(() => {});
    api<Variant[]>(`/exams?subject=${id}`).then(setVariants).catch(() => {});
    api<ExamHistory[]>(`/exams/sessions?subject=${id}&limit=10`).then(setHistory).catch(() => {});
  }, [id]);

  const subject = subjects?.find((s) => s.id === id);
  const orderedTopics = groupedTopics(subject?.topics ?? []);
  if (subjects && !subject) return <Navigate to="/app" replace />;
  const st = stats?.subjects.find((s) => s.id === id);
  const topicStats = Object.fromEntries((st?.topics ?? []).map((x) => [x.id, x]));
  const date = (d: string) => new Date(d).toLocaleDateString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  const start = async (v: Variant) => {
    if (v.active_session_id) return nav(`/app/exams/${v.active_session_id}`);
    setBusy(v.id);
    try { nav(`/app/exams/${(await api<ExamSession>(`/exams/${v.id}/start`, { method: "POST" })).id}`); }
    catch (e) { toast(e instanceof ApiError ? e.message : t.common.error, "err"); setBusy(""); }
  };

  return (
    <>
      <div className="page-head">
        <Link to="/app" className="back"><ArrowLeft size={14} /> {l.toDashboard}</Link>
        <h1>{subject?.name ?? "…"}</h1>
        <div className="row">
          <Link className="btn primary" to={`/app/train/${id}`}><Shuffle size={16} /> {l.trainAll}</Link>
          {st?.forecast != null && <span className="badge accent">{t.stats.forecast}: {st.forecast}</span>}
        </div>
      </div>

      <div className="cols subject-cols">
        <section className="glass panel">
          <div className="panel-top"><h2>{l.topics}</h2><span className="progress-count">{subject?.topics.length ?? 0}</span></div>
          <div className="topic-list">
            {orderedTopics.map((tp, i) => {
              const s = topicStats[tp.id];
              return (
                <div key={tp.id}>
                  {tp.chapter && (i === 0 || orderedTopics[i - 1].chapter !== tp.chapter) && <h3 className="topic-chapter">{tp.chapter}</h3>}
                  <div className="topic-row">
                    <div>
                      <b>{tp.title}</b>
                      <small className="muted">{t.dashboard.tasks(tp.tasks)}{s?.total ? ` · ${pct(s.accuracy)}` : ""}</small>
                    </div>
                    {s && s.status !== "new" && <span className={`badge ${STATUS_BADGE[s.status]}`}>{l.status[s.status]}</span>}
                    <Link className="icon-btn" to={`/app/subjects/${id}/topics/${tp.id}`} aria-label={`${l.theory}: ${tp.title}`} title={l.theory}><BookOpen size={16} /></Link>
                    {tp.tasks > 0 && <Link className="icon-btn" to={`/app/train/${id}?topic=${tp.id}`} aria-label={`${l.trainTopic}: ${tp.title}`} title={l.trainTopic}><Play size={15} /></Link>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="stack">
          <section className="glass panel">
            <div className="panel-top"><h2>{l.exams}</h2><ListChecks size={18} /></div>
            <p className="muted">{l.examsLead}</p>
            {!variants.length && <p className="muted">{l.noExams}</p>}
            {variants.map((v, i) => (
              <motion.div key={v.id} className="variant-row" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
                <div>
                  <b>{v.title}</b>
                  <small className="muted"><Clock size={11} /> {l.minutes(v.minutes)} · {l.tasksCount(v.tasks)}{v.best_score != null ? ` · ${l.best(v.best_score)}` : ""}</small>
                </div>
                <button className={`btn sm ${v.active_session_id ? "primary" : ""}`} disabled={busy === v.id} onClick={() => start(v)}>
                  {v.active_session_id ? l.resume : v.attempts ? l.retry : l.start} <ArrowUpRight size={14} />
                </button>
              </motion.div>
            ))}
          </section>

          <section className="glass panel">
            <div className="panel-top"><h2>{l.history}</h2></div>
            {!history.length && <p className="muted">{l.noHistory}</p>}
            {history.map((h) => (
              <Link key={h.id} className="variant-row" to={`/app/exams/${h.id}`}>
                <div><b>{h.title}</b><small className="muted">{date(h.started_at)}</small></div>
                {h.finished_at ? <span className="score-pill">{h.score}</span> : <span className="badge accent">{l.resume}</span>}
              </Link>
            ))}
          </section>
        </div>
      </div>
    </>
  );
}
