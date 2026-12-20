import { ArrowLeft, ArrowRight, BookOpen, Play } from "lucide-react";
import { Link, Navigate, useParams } from "react-router-dom";
import { MathText } from "../components/MathText";
import { useI18n } from "../i18n";
import { groupedTopics, useSubjects } from "../learn";

export default function TopicTheory() {
  const { id, topicId } = useParams();
  const subjects = useSubjects();
  const { t } = useI18n();
  const l = t.learn;
  const subject = subjects?.find((s) => s.id === id);
  const topic = subject?.topics.find((tp) => tp.id === topicId);
  if (subjects && !topic) return <Navigate to={`/app/subjects/${id}`} replace />;
  if (!topic) return <div className="splash small"><div className="spinner" /></div>;
  const orderedTopics = groupedTopics(subject!.topics);
  const index = orderedTopics.findIndex((tp) => tp.id === topicId);
  const next = orderedTopics[index + 1];

  return (
    <article className="theory-page">
      <Link className="back" to={`/app/subjects/${id}`}><ArrowLeft size={15} /> {l.theoryBack}</Link>
      <header className="theory-hero">
        <span className="eyebrow"><BookOpen size={16} /> {topic.chapter || subject!.name} / {l.theory}</span>
        <h1>{topic.title}</h1>
        <p>{l.theoryLead}</p>
        <div className="theory-hero-meta"><span>{l.theoryCount(topic.theory.length)}</span><span>{t.dashboard.tasks(topic.tasks)}</span></div>
      </header>
      <section className="theory-sheet" aria-label={l.theory}>
        {topic.guide.length > 0 && <div className="theory-guide">
          <div className="theory-guide-heading"><span className="eyebrow">{l.theory}</span><h2>{l.guideTitle}</h2></div>
          <div className="theory-guide-grid">{topic.guide.map((block, i) => (
            <article className={`theory-guide-card theory-guide-card-${i % 3}`} key={i}>
              <span className="theory-guide-number">{String(i + 1).padStart(2, "0")}</span>
              <h3>{block.title}</h3>
              <p><MathText text={block.body} /></p>
            </article>
          ))}</div>
        </div>}
        <div className="theory-formula-heading"><h2>{l.formulaTitle}</h2><span className="muted">{l.theoryCount(topic.theory.length)}</span></div>
        {topic.theory.length ? (
          <div className="theory-table-wrap">
            <table className="theory-table">
              <thead><tr><th scope="col">№</th><th scope="col">{l.theoryName}</th><th scope="col">{l.theoryFormula}</th><th scope="col">{l.theoryNote}</th></tr></thead>
              <tbody>{topic.theory.map((row, i) => (
                <tr key={i}>
                  <td className="theory-index">{String(i + 1).padStart(2, "0")}</td>
                  <th scope="row">{row.name}</th>
                  <td className="theory-formula"><span className="theory-mobile-label">{l.theoryFormula}</span><MathText text={row.formula} /></td>
                  <td className="theory-note">{row.note && <span className="theory-mobile-label">{l.theoryNote}</span>}<MathText text={row.note} /></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="muted theory-empty">{l.theoryEmpty}</p>}
      </section>
      <nav className="theory-actions" aria-label={l.theory}>
        {topic.tasks > 0 ? <Link className="btn primary" to={`/app/train/${id}?topic=${topic.id}`}><Play size={16} /> {l.theoryStart}</Link> : <span className="muted">{l.theoryNoTasks}</span>}
        {next && <Link className="theory-next" to={`/app/subjects/${id}/topics/${next.id}`}>{next.title} <ArrowRight size={16} /></Link>}
      </nav>
    </article>
  );
}
