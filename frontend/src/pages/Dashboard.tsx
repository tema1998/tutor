import { motion } from "framer-motion";
import { ArrowUpRight, Atom, BookOpenText, Calculator, Flame, Gauge, RotateCcw, Target, Users, Zap, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { QuoteCard } from "../components/Quote";
import { useI18n } from "../i18n";
import { pct, useSubjects, type Limits, type MistakeSummary, type Stats } from "../learn";

export const SUBJECT_ICONS: Record<string, LucideIcon> = { math: Calculator, russian: BookOpenText, physics: Atom };

export default function Dashboard() {
  const { user } = useAuth();
  const { t } = useI18n();
  const d = t.dashboard;
  const subjects = useSubjects();
  const [stats, setStats] = useState<Stats | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);
  const [mistakes, setMistakes] = useState<MistakeSummary | null>(null);
  useEffect(() => {
    if (user!.role !== "student") return;
    api<Stats>("/stats").then(setStats).catch(() => {});
    api<Limits>("/me/limits").then(setLimits).catch(() => {});
    api<MistakeSummary>("/mistakes/summary").then(setMistakes).catch(() => {});
  }, [user]);
  if (user!.role === "parent") return <Navigate to="/app/family" replace />;

  const name = user!.full_name.trim().split(/\s+/)[0];
  const bySubject = Object.fromEntries((stats?.subjects ?? []).map((s) => [s.id, s]));
  const forecasts = (stats?.subjects ?? []).map((s) => s.forecast).filter((f): f is number => f != null);
  const weak = (stats?.subjects ?? []).flatMap((s) => s.topics.filter((tp) => tp.status === "weak").map((tp) => ({ ...tp, subject: s })))
    .sort((a, b) => (a.accuracy ?? 0) - (b.accuracy ?? 0)).slice(0, 4);
  const q = limits?.daily_tasks;
  const cards: [string, string | number, LucideIcon][] = [
    [d.streak, stats?.streak ?? "—", Flame], [d.today, stats?.today ?? "—", Zap],
    [d.accuracy, pct(stats?.accuracy), Target], [d.forecast, forecasts.length ? Math.max(...forecasts) : "—", Gauge],
  ];

  return (
    <>
      <motion.div className="page-head dashboard-head" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
        <div><span className="eyebrow">{d.eyebrow}</span><h1>{name ? d.hello(name) : d.helloAnon}</h1><p className="muted">{d.lead}</p></div>
      </motion.div>

      <div className="learn-stats">
        {cards.map(([label, value, Icon], i) => (
          <motion.div className="glass stat" key={label} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
            <span className="panel-label mono row"><Icon size={13} /> {label.toUpperCase()}</span><b>{value}</b>
          </motion.div>
        ))}
      </div>

      {q && q.limit != null && (
        <div className="glass limit-bar">
          <span>{d.freeLeft(q.left ?? 0, q.limit)}</span>
          <div className="progress-line"><span style={{ width: `${Math.min(100, (q.used / q.limit) * 100)}%` }} /></div>
          <div className="row">
            {!user!.parent_id && <Link className="btn sm ghost" to="/app/family"><Users size={14} /> {d.askParent}</Link>}
            <Link className="btn sm primary" to="/app/billing">{d.upgrade} <ArrowUpRight size={14} /></Link>
          </div>
        </div>
      )}

      <div className="dash-cols">
        <section>
          <h2 className="section-title">{d.subjects}</h2>
          <div className="subject-grid">
            {(subjects ?? []).map((s, i) => {
              const Icon = SUBJECT_ICONS[s.id] ?? BookOpenText;
              const st = bySubject[s.id];
              return (
                <motion.article key={s.id} className="glass subject-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 + i * 0.05 }}>
                  <div className="subject-top"><span className="subject-icon"><Icon size={22} /></span>{st?.forecast != null && <span className="badge accent">{d.forecast} {st.forecast}</span>}</div>
                  <h3>{s.name}</h3>
                  <p className="muted">{s.tasks ? `${d.tasks(s.tasks)} · ${d.exams(s.exams)}` : d.noTasks}</p>
                  <div className="progress-line"><span style={{ width: pct(st?.accuracy ?? 0) }} /></div>
                  <small className="muted">{d.accuracy}: {pct(st?.accuracy)}</small>
                  <div className="row subject-actions">
                    <Link className="btn sm primary" to={`/app/train/${s.id}`}>{d.train}</Link>
                    <Link className="btn sm ghost" to={`/app/subjects/${s.id}`}>{d.open} <ArrowUpRight size={14} /></Link>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </section>
        <aside className="dash-side">
          <section className={`glass panel mistakes-widget${mistakes?.due ? " due" : ""}`}>
            <span className="panel-label mono row"><RotateCcw size={13} /> {d.mistakes.toUpperCase()}</span>
            {mistakes && (mistakes.open || mistakes.resolved) ? <>
              <b className="mistakes-due">{d.mistakesDue(mistakes.due)}</b>
              <small className="muted">{d.mistakesOpen(mistakes.open, mistakes.resolved)}</small>
              <Link className={`btn sm ${mistakes.due ? "primary" : "ghost"}`} to="/app/mistakes">{d.mistakesStart} <ArrowUpRight size={14} /></Link>
            </> : <p className="muted">{d.mistakesEmpty}</p>}
          </section>
          <QuoteCard />
          <section className="glass panel">
            <span className="panel-label mono">{d.weak.toUpperCase()}</span>
            {weak.length ? weak.map((w) => (
              <Link key={w.id} className="weak-row" to={`/app/train/${w.subject.id}?topic=${w.id}`}>
                <span><b>{w.title}</b><small className="muted">{w.subject.name}</small></span><span className="badge bad">{pct(w.accuracy)}</span>
              </Link>
            )) : <p className="muted">{d.weakEmpty}</p>}
          </section>
        </aside>
      </div>
    </>
  );
}
