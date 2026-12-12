import { motion } from "framer-motion";
import { ArrowLeft, Flame, Gauge, Target, Zap, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { pct, type Stats } from "../learn";
import { useToast } from "../toast";

const STATUS_BADGE: Record<string, string> = { weak: "bad", medium: "accent", strong: "ok", new: "" };

export default function StatsPage() {
  const [params] = useSearchParams();
  const student = params.get("student");
  const { t, locale } = useI18n();
  const s = t.stats, l = t.learn;
  const toast = useToast();
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    api<Stats>(`/stats${student ? `?student_id=${student}` : ""}`).then(setStats)
      .catch((e) => toast(e instanceof ApiError ? e.message : t.common.error, "err"));
  }, [student, toast, t.common.error]);

  if (!stats) return <div className="splash small"><div className="spinner" /></div>;
  const max = Math.max(1, ...stats.activity.map((d) => d.count));
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short" });
  const cards: [string, string | number, LucideIcon][] = [
    [s.streak, stats.streak, Flame], [s.week, stats.week, Zap], [s.total, stats.total, Gauge], [s.accuracy, pct(stats.accuracy), Target],
  ];

  return (
    <>
      <div className="page-head">
        {student && <Link to="/app/family" className="back"><ArrowLeft size={14} /> {t.shell.children}</Link>}
        <span className="eyebrow">{s.eyebrow}</span>
        <h1>{student ? s.childTitle(stats.student) : s.title}</h1>
        <p className="muted">{s.lead}</p>
      </div>
      <div className="learn-stats">
        {cards.map(([label, value, Icon], i) => (
          <motion.div className="glass stat" key={label} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
            <span className="panel-label mono row"><Icon size={13} /> {label.toUpperCase()}</span><b>{value}</b>
          </motion.div>
        ))}
      </div>

      <section className="glass panel admin-chart">
        <div className="panel-top"><h2>{s.activity}</h2><span className="progress-count">{stats.activity.reduce((a, d) => a + d.count, 0)}</span></div>
        <div className="bars activity-bars">
          {stats.activity.map((d) => (
            <div key={d.date} className="bar" title={`${day(d.date)}: ${d.count} (${d.correct} ✓)`}>
              <span style={{ height: `${(d.count / max) * 100}%` }} className={d.count ? "on" : ""} />
              <small className="mono">{d.date.slice(8)}</small>
            </div>
          ))}
        </div>
      </section>

      {!stats.total && <p className="muted">{s.noData}</p>}
      <div className="stats-subjects">
        {stats.subjects.map((sub) => (
          <section key={sub.id} className="glass panel">
            <div className="panel-top"><h2>{sub.name}</h2><span className="muted">{s.tasks(sub.total)} · {pct(sub.accuracy)}</span></div>
            <div className="forecast">
              <span className="panel-label mono">{s.forecast.toUpperCase()}</span>
              <b>{sub.forecast ?? "—"}</b>{sub.forecast == null && <small className="muted">{s.forecastNone}</small>}
            </div>
            <span className="panel-label mono">{s.exams.toUpperCase()}</span>
            {sub.exams.length ? (
              <div className="exam-spark">
                {sub.exams.map((e) => <Link key={e.id} to={`/app/exams/${e.id}`} title={`${day(e.date.slice(0, 10))}: ${e.score}`} style={{ height: `${Math.max(6, e.score)}%` }} />)}
              </div>
            ) : <p className="muted">{s.noExams}</p>}
            <span className="panel-label mono">{s.topics.toUpperCase()}</span>
            <div className="topic-list compact">
              {sub.topics.filter((tp) => tp.total).sort((a, b) => (a.accuracy ?? 0) - (b.accuracy ?? 0)).map((tp) => (
                <div className="topic-row" key={tp.id}>
                  <div><b>{tp.title}</b><small className="muted">{s.tasks(tp.total)} · {pct(tp.accuracy)}</small></div>
                  <span className={`badge ${STATUS_BADGE[tp.status]}`}>{l.status[tp.status]}</span>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
      <p className="muted billing-note">{s.forecastNote}</p>
    </>
  );
}
