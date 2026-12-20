import { motion } from "framer-motion";
import { ArrowDown, ArrowUp, BookOpen, Check, ChevronLeft, ChevronRight, Copy, Eye, FileUp, Flag, Layers, Loader2, Plus, Save, Search, Shuffle, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { Field } from "../components/bits";
import { ImageInput } from "../components/ImageInput";
import { MathText } from "../components/MathText";
import { Solution, TaskView } from "../components/TaskView";
import { useI18n } from "../i18n";
import type { TheoryBlock, TheoryRow } from "../learn";
import ImportCsv from "./ImportCsv";
import { useToast } from "../toast";

type SubjectA = { id: string; name: string; position: number; exam_minutes: number; is_active: boolean; tasks: number; published: number; variants: number };
type TopicA = { id: string; subject_id: string; title: string; position: number; tasks: number; chapter: string; theory: TheoryRow[]; guide: TheoryBlock[] };
type TaskA = {
  id: string; subject_id: string; topic_id: string | null; part: "A" | "B"; kind: "single" | "multiple" | "short"; text: string;
  image_url: string; options: string[]; answer: string[]; solution: string; difficulty: number; points: number; source: string; is_published: boolean;
  skills: string[]; option_notes: string[]; cluster_id: string | null; origin?: "manual" | "import" | "ai"; reports?: number;
  ai_meta?: { status?: "ok" | "mismatch" | "unchecked"; claimed?: string; computed?: string; solver?: string; notes?: string[]; changes?: string; answer_expr?: string; image_note?: string };
};
type ReportA = { id: string; task_id: string; task_text: string; subject_id: string; user: string; reason: string; message: string; status: string; created_at: string };
type UsageRow = { key: string; requests: number; prompt_tokens: number; completion_tokens: number; cost_usd: number };
type Usage = { days: number; total: UsageRow; by_kind: UsageRow[]; by_day: UsageRow[] };
type VariantA = { id: string; subject_id: string; title: string; description: string; minutes: number; task_ids: string[]; is_published: boolean; sessions: number };

const PAGE = 20;
const blank = (subject_id: string, topic_id: string | null): Omit<TaskA, "id"> => ({
  subject_id, topic_id, part: "A", kind: "single", text: "", image_url: "", options: ["", "", "", "", ""], answer: [],
  solution: "", difficulty: 1, points: 1, source: "", is_published: false, skills: [], option_notes: [], cluster_id: null,
});

function useFail() {
  const toast = useToast();
  const { t } = useI18n();
  return useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : t.common.error, "err"), [toast, t.common.error]);
}

export default function AdminContent() {
  const { t } = useI18n();
  const c = t.content;
  const fail = useFail();
  const toast = useToast();
  const [subjects, setSubjects] = useState<SubjectA[]>([]);
  const [subject, setSubject] = useState("");
  const [topics, setTopics] = useState<TopicA[]>([]);
  const [tab, setTab] = useState<"tasks" | "variants" | "topics" | "reports" | "ai">("tasks");
  const loadSubjects = useCallback(() => api<SubjectA[]>("/admin/content/subjects").then((r) => { setSubjects(r); setSubject((s) => s || r[0]?.id || ""); }).catch(fail), [fail]);
  const loadTopics = useCallback(() => {
    if (subject) api<TopicA[]>(`/admin/content/topics?subject_id=${subject}`)
      .then((items) => setTopics(items.map((topic) => ({
        ...topic, chapter: topic.chapter || "", theory: Array.isArray(topic.theory) ? topic.theory : [],
        guide: Array.isArray(topic.guide) ? topic.guide : [],
      })))).catch(fail);
  }, [subject, fail]);
  useEffect(() => { loadSubjects(); }, [loadSubjects]);
  useEffect(() => { loadTopics(); }, [loadTopics]);
  const subj = subjects.find((s) => s.id === subject);
  const toggleSubject = async (s: SubjectA) => {
    try {
      await api(`/admin/content/subjects/${s.id}`, { method: "PATCH", body: { is_active: !s.is_active } });
      toast(c.subjectToggled(s.name, !s.is_active));
      loadSubjects();
    } catch (e) { fail(e); }
  };

  return (
    <div className="content-admin">
      <div className="row content-bar">
        <div className="seg" role="tablist" aria-label={c.subject}>
          {subjects.map((s) => <button key={s.id} role="tab" aria-selected={s.id === subject} className={`${s.id === subject ? "active" : ""}${s.is_active ? "" : " off"}`} onClick={() => setSubject(s.id)}>{s.name}</button>)}
        </div>
        <div className="seg" role="tablist">
          {(["tasks", "variants", "topics", "reports", "ai"] as const).map((k) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>{c[k]}</button>)}
        </div>
      </div>
      {subj && (
        <div className="row content-stats">
          <p className="muted">{c.stats(subj.tasks, subj.published, subj.variants)}</p>
          <button className={`btn sm ${subj.is_active ? "ghost" : "primary"}`} onClick={() => toggleSubject(subj)}>
            {subj.is_active ? c.disableSubject : c.enableSubject}
          </button>
          <span className={`badge${subj.is_active ? " ok" : ""}`}>{subj.is_active ? c.subjectOn : c.subjectOff}</span>
        </div>
      )}
      {subject && tab === "tasks" && <Tasks key={subject} subject={subject} topics={topics} onChange={() => { loadSubjects(); loadTopics(); }} />}
      {subject && tab === "variants" && <Variants key={subject} subject={subject} minutes={subj?.exam_minutes ?? 120} onChange={loadSubjects} />}
      {subj && tab === "topics" && <Topics key={subject} subject={subj} topics={topics} onChange={() => { loadSubjects(); loadTopics(); }} />}
      {tab === "reports" && <Reports topics={topics} onChange={() => { loadSubjects(); loadTopics(); }} />}
      {tab === "ai" && <AiUsage />}
    </div>
  );
}

function Tasks({ subject, topics, onChange }: { subject: string; topics: TopicA[]; onChange: () => void }) {
  const { t } = useI18n();
  const c = t.content;
  const fail = useFail();
  const [filter, setFilter] = useState({ topic: "", part: "", status: "", q: "", origin: "", flag: "" });
  const [cluster, setCluster] = useState("");
  const [classifying, setClassifying] = useState(false);
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [items, setItems] = useState<TaskA[]>([]);
  const [total, setTotal] = useState(0);
  const [editing, setEditing] = useState<TaskA | Omit<TaskA, "id"> | null>(null);
  const [importing, setImporting] = useState(false);
  const load = useCallback(() => {
    const qs = new URLSearchParams({ subject_id: subject, limit: String(PAGE), offset: String(page * PAGE), q: query });
    if (filter.topic === "none") qs.set("no_topic", "true"); else if (filter.topic) qs.set("topic_id", filter.topic);
    if (filter.part) qs.set("part", filter.part);
    if (filter.status) qs.set("published", String(filter.status === "published"));
    if (filter.origin) qs.set("origin", filter.origin);
    if (filter.flag) qs.set(filter.flag, "true");
    if (cluster) qs.set("cluster_id", cluster);
    api<{ items: TaskA[]; total: number }>(`/admin/content/tasks?${qs}`).then((r) => { setItems(r.items); setTotal(r.total); }).catch(fail);
  }, [subject, filter.topic, filter.part, filter.status, filter.origin, filter.flag, cluster, query, page, fail]);
  const classifyAll = async () => {
    setClassifying(true);
    let ok = 0;
    for (const x of items) {
      try { await api(`/admin/content/tasks/${x.id}/classify`, { method: "POST" }); ok++; } catch (e) { fail(e); break; }
    }
    setClassifying(false);
    toast(c.classifyDone(ok, items.length), ok ? "ok" : "err");
    load(); onChange();
  };
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const x = setTimeout(() => { setPage(0); setQuery(filter.q.trim()); }, 300); return () => clearTimeout(x); }, [filter.q]);
  const topicName = Object.fromEntries(topics.map((x) => [x.id, x.title]));
  const pages = Math.max(1, Math.ceil(total / PAGE));

  if (importing) return <ImportCsv subject={subject} topics={topics} onClose={(changed) => { setImporting(false); if (changed) { load(); onChange(); } }} />;
  if (editing) return <TaskEditor task={editing} topics={topics} onClose={(changed) => { setEditing(null); if (changed) { load(); onChange(); } }}
    onGroup={(cid) => { setEditing(null); setPage(0); setCluster(cid); onChange(); }} />;
  return (
    <section className="glass panel">
      <div className="panel-top content-filters">
        <label className="admin-search"><Search size={15} /><input value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} placeholder={c.search} maxLength={100} /></label>
        <select className="select" value={filter.topic} onChange={(e) => { setPage(0); setFilter({ ...filter, topic: e.target.value }); }}>
          <option value="">{c.anyTopic}</option><option value="none">{c.noTopic}</option>
          {topics.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
        </select>
        <select className="select" value={filter.part} onChange={(e) => { setPage(0); setFilter({ ...filter, part: e.target.value }); }}>
          <option value="">{c.anyPart}</option><option value="A">A</option><option value="B">B</option>
        </select>
        <select className="select" value={filter.status} onChange={(e) => { setPage(0); setFilter({ ...filter, status: e.target.value }); }}>
          <option value="">{c.anyStatus}</option><option value="published">{c.published}</option><option value="draft">{c.draft}</option>
        </select>
        <select className="select" value={filter.origin} onChange={(e) => { setPage(0); setFilter({ ...filter, origin: e.target.value }); }}>
          <option value="">{c.anyOrigin}</option>{Object.entries(c.origins).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="select" value={filter.flag} onChange={(e) => { setPage(0); setFilter({ ...filter, flag: e.target.value }); }}>
          <option value="">—</option><option value="reported">{c.withReports}</option><option value="no_skills">{c.noSkills}</option>
        </select>
        <button className="btn sm ghost" onClick={() => setImporting(true)}><FileUp size={15} /> {c.importCsv}</button>
        <button className="btn sm primary" onClick={() => setEditing(blank(subject, filter.topic && filter.topic !== "none" ? filter.topic : null))}><Plus size={15} /> {c.newTask}</button>
      </div>
      {(cluster || (filter.flag === "no_skills" && items.length > 0)) && (
        <div className="row content-stats">
          {cluster && <><span className="badge accent"><Layers size={12} /> {c.groupFilter}</span><button className="btn sm ghost" onClick={() => setCluster("")}><X size={13} /> {c.groupClear}</button></>}
          {filter.flag === "no_skills" && items.length > 0 && (
            <button className="btn sm primary" disabled={classifying} onClick={classifyAll} title={c.classifyHint}>
              {classifying ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {c.classifyAll(items.length)}
            </button>
          )}
        </div>
      )}
      <div className="table-wrap">
        <table className="admin-table task-table">
          <tbody>
            {items.map((x) => (
              <tr key={x.id} className={x.is_published ? "" : "off"} onClick={() => setEditing(x)}>
                <td className="mono">{x.part}</td>
                <td className="task-cell"><b><MathText text={x.text.length > 140 ? x.text.slice(0, 140) + "…" : x.text} /></b>
                  <small>{x.topic_id ? topicName[x.topic_id] : c.noTopic} · {c.kinds[x.kind]} · {c.difficulties[x.difficulty]}</small>
                  {!!x.skills.length && <span className="skill-chips tight">{x.skills.map((s) => <span key={s} className="chip sm">{s}</span>)}</span>}
                </td>
                <td className="task-badges">
                  {x.is_published ? <span className="badge ok">{c.published}</span> : <span className="badge">{c.draft}</span>}
                  {x.origin === "ai" && <span className={`badge ${x.ai_meta?.status === "ok" ? "ok" : x.ai_meta?.status === "mismatch" ? "bad" : ""}`}><Sparkles size={11} /> {c.origins.ai}</span>}
                  {x.cluster_id && <span className="badge" title={c.group}><Layers size={11} /></span>}
                  {!!x.reports && <span className="badge bad"><Flag size={11} /> {x.reports}</span>}
                </td>
              </tr>
            ))}
            {!items.length && <tr><td colSpan={3} className="muted empty">{c.noTasks}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="pager">
        <span>{c.count(total)}</span>
        <button className="icon-btn" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={t.common.back}><ChevronLeft size={17} /></button>
        <span className="mono">{page + 1} / {pages}</span>
        <button className="icon-btn" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label={t.common.forward}><ChevronRight size={17} /></button>
      </div>
    </section>
  );
}

function TaskEditor({ task, topics, onClose, onGroup }: { task: TaskA | Omit<TaskA, "id">; topics: TopicA[]; onClose: (changed: boolean) => void; onGroup?: (cluster: string) => void }) {
  const { t } = useI18n();
  const c = t.content;
  const toast = useToast();
  const fail = useFail();
  const [f, setF] = useState(task);
  const [shortText, setShortText] = useState(task.kind === "short" ? task.answer.join("; ") : "");
  const [preview, setPreview] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [skillsText, setSkillsText] = useState((task.skills ?? []).join(", "));
  const [aiBusy, setAiBusy] = useState("");
  const [changed, setChanged] = useState(false);
  const id = "id" in task ? task.id : null;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const notes = f.options.map((_, i) => f.option_notes?.[i] ?? "");
  const body = () => ({
    ...f, answer: f.kind === "short" ? shortText.split(";").map((s) => s.trim()).filter(Boolean) : f.answer, options: f.kind === "short" ? [] : f.options,
    skills: skillsText.split(",").map((s) => s.trim()).filter(Boolean), option_notes: f.kind !== "short" && notes.some(Boolean) ? notes : [],
  });

  const classify = async () => {
    if (!id) return;
    setAiBusy("classify");
    try {
      const x = await api<TaskA>(`/admin/content/tasks/${id}/classify`, { method: "POST" });
      setF({ ...f, topic_id: x.topic_id, skills: x.skills, difficulty: x.difficulty, option_notes: x.option_notes });
      setSkillsText(x.skills.join(", ")); setChanged(true); toast(c.saved);
    } catch (e) { fail(e); }
    finally { setAiBusy(""); }
  };
  const analogs = async (n = 3) => {
    if (!id) return;
    let ok = 0, group = f.cluster_id;
    for (let i = 1; i <= n; i++) {
      setAiBusy(c.analogsProgress(i, n));
      try { const r = await api<{ task: TaskA; status: string }>(`/admin/content/tasks/${id}/analog`, { body: {} }); ok++; group = r.task.cluster_id; }
      catch (e) { fail(e); }
    }
    setAiBusy("");
    setF((x) => ({ ...x, cluster_id: group })); setChanged(true);
    toast(c.analogsDone(ok, n), ok ? "ok" : "err");
    if (ok && group) onGroup?.(group);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api(id ? `/admin/content/tasks/${id}` : "/admin/content/tasks", { method: id ? "PUT" : "POST", body: body() });
      toast(c.saved); onClose(true);
    } catch (err) { fail(err); }
  };
  const remove = async () => { try { await api(`/admin/content/tasks/${id}`, { method: "DELETE" }); toast(c.deleted); onClose(true); } catch (err) { fail(err); } };
  const markCorrect = (i: number) => {
    const k = String(i);
    set("answer", f.kind === "single" ? [k] : f.answer.includes(k) ? f.answer.filter((a) => a !== k) : [...f.answer, k].sort());
  };
  const setKind = (kind: TaskA["kind"]) => setF({ ...f, kind, part: kind === "short" ? "B" : f.part === "B" && f.kind === "short" ? "A" : f.part, answer: kind === "single" ? f.answer.slice(0, 1) : f.answer, options: kind !== "short" && !f.options.length ? ["", "", "", "", ""] : f.options });

  return (
    <motion.form className="glass panel task-editor" onSubmit={save} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="panel-top">
        <h2>{id ? c.editTask : c.newTask}</h2>
        <div className="row">
          <button type="button" className={`btn sm ${preview ? "primary" : "ghost"}`} onClick={() => setPreview(!preview)}><Eye size={14} /> {c.preview}</button>
          <button type="button" className="icon-btn" onClick={() => onClose(changed)} aria-label={t.common.cancel}><X size={17} /></button>
        </div>
      </div>
      {preview ? (
        <div className="preview-box">
          <TaskView task={{ ...body(), id: "preview", topic: f.topic_id ? topics.find((x) => x.id === f.topic_id)?.title ?? "" : "" } as never} value={[]} correct={body().answer} />
          <Solution text={f.solution} />
        </div>
      ) : <>
        <div className="form-grid">
          <label className="field-label">{c.topic}<select className="select" value={f.topic_id ?? ""} onChange={(e) => set("topic_id", e.target.value || null)}>
            <option value="">{c.noTopic}</option>{topics.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>
          <label className="field-label">{c.kind}<select className="select" value={f.kind} onChange={(e) => setKind(e.target.value as TaskA["kind"])}>
            {Object.entries(c.kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="field-label">{c.part}<select className="select" value={f.part} onChange={(e) => set("part", e.target.value as "A" | "B")}><option>A</option><option>B</option></select></label>
          <label className="field-label">{c.difficulty}<select className="select" value={f.difficulty} onChange={(e) => set("difficulty", +e.target.value)}>
            {[1, 2, 3].map((d) => <option key={d} value={d}>{c.difficulties[d]}</option>)}</select></label>
          <label className="field-label">{c.points}<input className="select" type="number" min={1} max={10} value={f.points} onChange={(e) => set("points", +e.target.value || 1)} /></label>
        </div>
        <div className="ai-tools row">
          <button type="button" className="btn sm ghost" disabled={!id || !!aiBusy} title={id ? c.classifyHint : c.saveFirst} onClick={classify}>
            {aiBusy === "classify" ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {c.classify}
          </button>
          <button type="button" className="btn sm ghost" disabled={!id || !!aiBusy} title={id ? c.analogsHint : c.saveFirst} onClick={() => analogs(3)}>
            {aiBusy && aiBusy !== "classify" ? <Loader2 size={14} className="spin" /> : <Copy size={14} />} {c.analogs}
          </button>
          {aiBusy && aiBusy !== "classify" && <small className="muted">{aiBusy}</small>}
          {f.cluster_id && <>
            <span className="badge"><Layers size={12} /> {c.group}</span>
            {onGroup && <button type="button" className="btn sm ghost" onClick={() => onGroup(f.cluster_id!)}>{c.groupShow}</button>}
            <button type="button" className="btn sm ghost" onClick={() => set("cluster_id", null)}><X size={13} /> {c.groupDetach}</button>
          </>}
        </div>
        {f.ai_meta?.status && (
          <div className={`ai-info ${f.ai_meta.status}`}>
            <strong>{c.aiMeta}: {c.aiStatus[f.ai_meta.status]}</strong>
            <small className="muted">{c.aiCheck(f.ai_meta.claimed ?? "", f.ai_meta.computed ?? "", f.ai_meta.solver ?? "")}{f.ai_meta.answer_expr ? ` · ${c.aiFormula}: ${f.ai_meta.answer_expr}` : ""}</small>
            {f.ai_meta.changes && <span>{f.ai_meta.changes}</span>}
            {f.ai_meta.notes?.map((n, k) => <span key={k} className="csv-err">{n}</span>)}
            {f.ai_meta.image_note && <span><b>{c.aiDraw}:</b> {f.ai_meta.image_note}</span>}
          </div>
        )}
        <label className="field-label">{c.text}<textarea className="text-area" rows={5} required maxLength={10000} value={f.text} onChange={(e) => set("text", e.target.value)} /></label>
        <small className="muted">{c.textHint}</small>
        <label className="field-label">{c.imageUrl}
          <ImageInput value={f.image_url} onChange={(url) => set("image_url", url)} />
        </label>
        {f.kind === "short" ? (
          <Field label={c.answers} required maxLength={500} value={shortText} onChange={(e) => setShortText(e.target.value)} />
        ) : (
          <div className="option-editor">
            <span className="field-label">{c.options} · <span className="muted">{c.correctMark}</span></span>
            {f.options.map((o, i) => (
              <div className="option-edit" key={i}>
                <input type={f.kind === "single" ? "radio" : "checkbox"} name="correct" checked={f.answer.includes(String(i))} onChange={() => markCorrect(i)} aria-label={c.correctMark} />
                <input className="select grow" value={o} placeholder={c.option(i + 1)} maxLength={1000} onChange={(e) => set("options", f.options.map((x, j) => (j === i ? e.target.value : x)))} />
                <input className="select option-note" value={notes[i]} placeholder={c.optionNote} maxLength={300} onChange={(e) => set("option_notes", notes.map((x, j) => (j === i ? e.target.value : x)))} />
                <button type="button" className="icon-btn sm-btn" disabled={f.options.length <= 2} aria-label={t.common.delete}
                  onClick={() => setF({ ...f, options: f.options.filter((_, j) => j !== i), option_notes: notes.filter((_, j) => j !== i), answer: f.answer.filter((a) => a !== String(i)).map((a) => (+a > i ? String(+a - 1) : a)) })}><X size={14} /></button>
              </div>
            ))}
            {f.options.length < 10 && <button type="button" className="btn sm ghost" onClick={() => set("options", [...f.options, ""])}><Plus size={14} /> {c.addOption}</button>}
          </div>
        )}
        <label className="field-label">{c.solution}<textarea className="text-area" rows={4} maxLength={20000} value={f.solution} onChange={(e) => set("solution", e.target.value)} /></label>
        <label className="field-label">{c.skills}<input className="select" value={skillsText} maxLength={500} onChange={(e) => setSkillsText(e.target.value)} /></label>
        <small className="muted">{c.skillsHint}</small>
        <Field label={c.source} maxLength={200} value={f.source} onChange={(e) => set("source", e.target.value)} />
      </>}
      <label className="check"><input type="checkbox" checked={f.is_published} onChange={(e) => set("is_published", e.target.checked)} /><span>{c.publish}</span></label>
      <div className="row">
        <button className="btn primary"><Save size={15} /> {t.common.save}</button>
        {id && (confirmDel
          ? <span className="row"><span className="muted">{c.deleteConfirm}</span><button type="button" className="btn sm danger-btn" onClick={remove}>{t.common.delete}</button><button type="button" className="btn sm ghost" onClick={() => setConfirmDel(false)}>{t.common.cancel}</button></span>
          : <button type="button" className="btn ghost" onClick={() => setConfirmDel(true)}><Trash2 size={15} /> {t.common.delete}</button>)}
      </div>
    </motion.form>
  );
}

function Variants({ subject, minutes, onChange }: { subject: string; minutes: number; onChange: () => void }) {
  const { t } = useI18n();
  const c = t.content;
  const toast = useToast();
  const fail = useFail();
  const [items, setItems] = useState<VariantA[]>([]);
  const [open, setOpen] = useState<VariantA | null>(null);
  const [gen, setGen] = useState({ title: "", part_a: 18, part_b: 12, minutes });
  const load = useCallback(() => api<VariantA[]>(`/admin/content/variants?subject_id=${subject}`).then(setItems).catch(fail), [subject, fail]);
  useEffect(() => { load(); }, [load]);

  const create = async (generate: boolean) => {
    try {
      const v = generate
        ? await api<VariantA>("/admin/content/variants/generate", { body: { subject_id: subject, ...gen, title: gen.title || c.newVariant } })
        : await api<VariantA>("/admin/content/variants", { body: { subject_id: subject, title: gen.title || c.newVariant, minutes: gen.minutes } });
      toast(c.saved); setOpen(v); load(); onChange();
    } catch (e) { fail(e); }
  };

  if (open) return <VariantEditor variant={open} onClose={() => { setOpen(null); load(); onChange(); }} />;
  return (
    <div className="cols">
      <section className="glass panel">
        <div className="panel-top"><h2>{c.variants}</h2><span className="progress-count">{items.length}</span></div>
        {items.map((v) => (
          <button key={v.id} className="variant-row as-button" onClick={() => setOpen(v)}>
            <div><b>{v.title}</b><small className="muted">{c.variantTasks(v.task_ids.length)} · {t.learn.minutes(v.minutes)} · {c.sessions(v.sessions)}</small></div>
            {v.is_published ? <span className="badge ok">{c.published}</span> : <span className="badge">{c.draft}</span>}
          </button>
        ))}
        {!items.length && <p className="muted">{t.learn.noExams}</p>}
      </section>
      <section className="glass panel">
        <span className="panel-label mono">{c.newVariant.toUpperCase()}</span>
        <Field label={c.title} maxLength={200} value={gen.title} onChange={(e) => setGen({ ...gen, title: e.target.value })} />
        <div className="form-grid">
          <label className="field-label">{c.minutes}<input className="select" type="number" min={5} max={600} value={gen.minutes} onChange={(e) => setGen({ ...gen, minutes: +e.target.value || 120 })} /></label>
          <label className="field-label">{c.partA}<input className="select" type="number" min={0} max={60} value={gen.part_a} onChange={(e) => setGen({ ...gen, part_a: +e.target.value })} /></label>
          <label className="field-label">{c.partB}<input className="select" type="number" min={0} max={40} value={gen.part_b} onChange={(e) => setGen({ ...gen, part_b: +e.target.value })} /></label>
        </div>
        <p className="muted">{c.generateHint}</p>
        <div className="row">
          <button className="btn primary" onClick={() => create(true)}><Shuffle size={15} /> {c.generate}</button>
          <button className="btn ghost" onClick={() => create(false)}><Plus size={15} /> {c.newVariant}</button>
        </div>
      </section>
    </div>
  );
}

function VariantEditor({ variant, onClose }: { variant: VariantA; onClose: () => void }) {
  const { t } = useI18n();
  const c = t.content;
  const toast = useToast();
  const fail = useFail();
  const [v, setV] = useState(variant);
  const [tasks, setTasks] = useState<Record<string, TaskA>>({});
  const [bank, setBank] = useState<TaskA[]>([]);
  const [q, setQ] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);

  useEffect(() => {
    // load the variant's tasks (and a page of the bank) to show their texts
    api<{ items: TaskA[] }>(`/admin/content/tasks?subject_id=${v.subject_id}&limit=100`).then((r) => {
      setTasks((m) => ({ ...m, ...Object.fromEntries(r.items.map((x) => [x.id, x])) }));
    }).catch(fail);
    Promise.all(variant.task_ids.map((id) => api<TaskA>(`/admin/content/tasks/${id}`).catch(() => null)))
      .then((xs) => setTasks((m) => ({ ...m, ...Object.fromEntries(xs.filter(Boolean).map((x) => [x!.id, x!])) })));
  }, [variant, v.subject_id, fail]);
  useEffect(() => {
    const x = setTimeout(() => api<{ items: TaskA[] }>(`/admin/content/tasks?subject_id=${v.subject_id}&published=true&limit=30&q=${encodeURIComponent(q.trim())}`)
      .then((r) => { setBank(r.items); setTasks((m) => ({ ...m, ...Object.fromEntries(r.items.map((t) => [t.id, t])) })); }).catch(fail), 300);
    return () => clearTimeout(x);
  }, [q, v.subject_id, fail]);

  const move = (i: number, d: number) => { const ids = [...v.task_ids]; [ids[i], ids[i + d]] = [ids[i + d], ids[i]]; setV({ ...v, task_ids: ids }); };
  const save = async () => {
    try {
      setV(await api<VariantA>(`/admin/content/variants/${v.id}`, { method: "PATCH", body: { title: v.title, description: v.description, minutes: v.minutes, is_published: v.is_published, task_ids: v.task_ids } }));
      toast(c.saved);
    } catch (e) { fail(e); }
  };
  const remove = async () => { try { await api(`/admin/content/variants/${v.id}`, { method: "DELETE" }); toast(c.deleted); onClose(); } catch (e) { fail(e); } };

  return (
    <section className="glass panel task-editor">
      <div className="panel-top"><h2>{v.title}</h2><button className="icon-btn" onClick={onClose} aria-label={t.common.back}><X size={17} /></button></div>
      <div className="form-grid">
        <Field label={c.title} maxLength={200} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
        <label className="field-label">{c.minutes}<input className="select" type="number" min={5} max={600} value={v.minutes} onChange={(e) => setV({ ...v, minutes: +e.target.value || 120 })} /></label>
      </div>
      <Field label={c.description} maxLength={1000} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
      <span className="panel-label mono">{c.variantTasks(v.task_ids.length).toUpperCase()}</span>
      <ol className="variant-tasks">
        {v.task_ids.map((id, i) => {
          const x = tasks[id];
          return (
            <li key={id}>
              <span className="mono">{x?.part ?? "?"}</span>
              <span className="grow">{x ? <MathText text={x.text.length > 120 ? x.text.slice(0, 120) + "…" : x.text} /> : id}</span>
              {x && !x.is_published && <span className="badge">{c.draft}</span>}
              <button className="icon-btn sm-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={c.up}><ArrowUp size={14} /></button>
              <button className="icon-btn sm-btn" disabled={i === v.task_ids.length - 1} onClick={() => move(i, 1)} aria-label={c.down}><ArrowDown size={14} /></button>
              <button className="icon-btn sm-btn" onClick={() => setV({ ...v, task_ids: v.task_ids.filter((t) => t !== id) })} aria-label={c.removeFromVariant}><X size={14} /></button>
            </li>
          );
        })}
      </ol>
      <details className="bank">
        <summary>{c.pickTasks}</summary>
        <label className="admin-search"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={c.search} /></label>
        {bank.filter((x) => !v.task_ids.includes(x.id)).map((x) => (
          <div key={x.id} className="bank-row">
            <span className="mono">{x.part}</span><span className="grow"><MathText text={x.text.length > 120 ? x.text.slice(0, 120) + "…" : x.text} /></span>
            <button className="btn sm ghost" onClick={() => setV({ ...v, task_ids: [...v.task_ids, x.id] })}><Plus size={14} /> {c.addToVariant}</button>
          </div>
        ))}
      </details>
      <label className="check"><input type="checkbox" checked={v.is_published} onChange={(e) => setV({ ...v, is_published: e.target.checked })} /><span>{c.publish}</span></label>
      <div className="row">
        <button className="btn primary" onClick={save}><Save size={15} /> {t.common.save}</button>
        {confirmDel
          ? <span className="row"><button className="btn sm danger-btn" onClick={remove}>{t.common.delete}</button><button className="btn sm ghost" onClick={() => setConfirmDel(false)}>{t.common.cancel}</button></span>
          : <button className="btn ghost" onClick={() => setConfirmDel(true)}><Trash2 size={15} /> {t.common.delete}</button>}
      </div>
    </section>
  );
}

function Topics({ subject, topics, onChange }: { subject: SubjectA; topics: TopicA[]; onChange: () => void }) {
  const { t } = useI18n();
  const c = t.content;
  const toast = useToast();
  const fail = useFail();
  const [title, setTitle] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [minutes, setMinutes] = useState(subject.exam_minutes);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [chapter, setChapter] = useState("");
  const [rows, setRows] = useState<TheoryRow[]>([]);
  const [guide, setGuide] = useState<TheoryBlock[]>([]);
  const [saving, setSaving] = useState(false);
  const choose = (x: TopicA) => {
    setSelected(x.id);
    setChapter(x.chapter);
    setRows(x.theory.map((row) => ({ ...row })));
    setGuide(x.guide.map((block) => ({ ...block })));
  };
  const setRow = (i: number, key: keyof TheoryRow, value: string) =>
    setRows((current) => current.map((row, n) => n === i ? { ...row, [key]: value } : row));
  const setBlock = (i: number, key: keyof TheoryBlock, value: string) =>
    setGuide((current) => current.map((block, n) => n === i ? { ...block, [key]: value } : block));
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); toast(c.saved); onChange(); } catch (e) { fail(e); } };

  return (
    <div className="cols">
      <section className="glass panel">
        <div className="panel-top"><h2>{c.topics}</h2><span className="progress-count">{topics.length}</span></div>
        {topics.map((x) => (
          <div className="topic-row" key={x.id}>
            <input className="select grow" value={edits[x.id] ?? x.title} maxLength={200} onChange={(e) => setEdits({ ...edits, [x.id]: e.target.value })} />
            <small className="muted">{c.count(x.tasks)}</small>
            <button className={`icon-btn sm-btn${selected === x.id ? " active" : ""}`} onClick={() => choose(x)}
              aria-label={`${c.theoryEdit}: ${x.title}`} title={c.theoryEdit}><BookOpen size={15} /></button>
            {edits[x.id] !== undefined && edits[x.id] !== x.title && <button className="icon-btn sm-btn" aria-label={t.common.save}
              onClick={() => run(async () => { await api(`/admin/content/topics/${x.id}`, { method: "PATCH", body: { title: edits[x.id] } }); setEdits(({ [x.id]: _, ...rest }) => rest); })}><Save size={14} /></button>}
            {confirmId === x.id
              ? <><button className="btn sm danger-btn" onClick={() => run(() => api(`/admin/content/topics/${x.id}`, { method: "DELETE" }).then(() => { setConfirmId(null); if (selected === x.id) setSelected(null); }))}>{t.common.delete}</button><button className="btn sm ghost" onClick={() => setConfirmId(null)}>{t.common.cancel}</button></>
              : <button className="icon-btn sm-btn" onClick={() => setConfirmId(x.id)} aria-label={t.common.delete} title={c.topicDeleteConfirm}><Trash2 size={14} /></button>}
          </div>
        ))}
        <form className="row inline-form" onSubmit={(e) => { e.preventDefault(); run(() => api("/admin/content/topics", { body: { subject_id: subject.id, title } }).then(() => setTitle(""))); }}>
          <Field label={c.newTopic} required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          <button className="btn sm primary"><Plus size={14} /></button>
        </form>
      </section>
      <section className="glass panel">
        <span className="panel-label mono">{subject.name.toUpperCase()}</span>
        <form className="row inline-form" onSubmit={(e) => { e.preventDefault(); run(() => api(`/admin/content/subjects/${subject.id}`, { method: "PATCH", body: { exam_minutes: minutes } })); }}>
          <label className="field-label">{c.examMinutes}<input className="select" type="number" min={10} max={600} value={minutes} onChange={(e) => setMinutes(+e.target.value || 120)} /></label>
          <button className="btn sm primary"><Save size={14} /></button>
        </form>
        {selected && <form className="theory-editor" onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          try {
            await api(`/admin/content/topics/${selected}`, { method: "PATCH", body: { chapter, theory: rows, guide } });
            toast(c.saved); onChange();
          } catch (err) { fail(err); } finally { setSaving(false); }
        }}>
          <h3>{c.theory}: {topics.find((x) => x.id === selected)?.title}</h3>
          <p className="muted">{c.theoryHint}</p>
          <label className="field-label">{c.chapter}
            <input className="select" value={chapter} maxLength={80} onChange={(e) => setChapter(e.target.value)} />
          </label>
          <h4>{c.guideTitle}</h4>
          <p className="muted">{c.guideHint}</p>
          {guide.map((block, i) => (
            <div className="guide-editor-row" key={i}>
              <label className="field-label">{c.guideBlockTitle}
                <input className="select" required maxLength={120} value={block.title} onChange={(e) => setBlock(i, "title", e.target.value)} />
              </label>
              <label className="field-label">{c.guideBody}
                <textarea className="text-area" rows={4} required maxLength={1200} value={block.body} onChange={(e) => setBlock(i, "body", e.target.value)} />
              </label>
              <button type="button" className="icon-btn" aria-label={t.common.delete} onClick={() => setGuide((current) => current.filter((_, n) => n !== i))}><Trash2 size={15} /></button>
              <div className="guide-editor-preview"><MathText text={block.body} /></div>
            </div>
          ))}
          <button type="button" className="btn sm" disabled={guide.length >= 6}
            onClick={() => setGuide((current) => [...current, { title: "", body: "" }])}><Plus size={15} /> {c.guideAdd}</button>
          <h4>{c.formulaTitle}</h4>
          {rows.map((row, i) => (
            <div className="theory-editor-row" key={i}>
              <span className="eyebrow">{String(i + 1).padStart(2, "0")}</span>
              <label className="field-label">{c.theoryName}<input className="select" required maxLength={120} value={row.name} onChange={(e) => setRow(i, "name", e.target.value)} /></label>
              <label className="field-label">{c.theoryFormula}<input className="select" required maxLength={500} value={row.formula} onChange={(e) => setRow(i, "formula", e.target.value)} /></label>
              <label className="field-label">{c.theoryNote}<input className="select" maxLength={300} value={row.note} onChange={(e) => setRow(i, "note", e.target.value)} /></label>
              <button type="button" className="icon-btn" aria-label={t.common.delete} onClick={() => setRows((current) => current.filter((_, n) => n !== i))}><Trash2 size={15} /></button>
              <div className="theory-editor-preview"><MathText text={row.formula} /></div>
            </div>
          ))}
          <div className="row">
            <button type="button" className="btn sm" disabled={rows.length >= 40} onClick={() => setRows((current) => [...current, { name: "", formula: "", note: "" }])}><Plus size={15} /> {c.theoryAdd}</button>
            <button className="btn sm primary" disabled={saving}><Save size={15} /> {t.common.save}</button>
          </div>
        </form>}
      </section>
    </div>
  );
}

function Reports({ topics, onChange }: { topics: TopicA[]; onChange: () => void }) {
  const { t } = useI18n();
  const c = t.content;
  const fail = useFail();
  const toast = useToast();
  const [status, setStatus] = useState("new");
  const [items, setItems] = useState<ReportA[]>([]);
  const [editing, setEditing] = useState<TaskA | null>(null);
  const load = useCallback(() => api<ReportA[]>(`/admin/content/reports?status=${status}`).then(setItems).catch(fail), [status, fail]);
  useEffect(() => { load(); }, [load]);
  const setReport = async (r: ReportA, s: string) => {
    try { await api(`/admin/content/reports/${r.id}`, { method: "PATCH", body: { status: s } }); toast(c.saved); load(); } catch (e) { fail(e); }
  };
  const open = async (r: ReportA) => { try { setEditing(await api<TaskA>(`/admin/content/tasks/${r.task_id}`)); } catch (e) { fail(e); } };

  if (editing) return <TaskEditor task={editing} topics={topics} onClose={(changed) => { setEditing(null); if (changed) { load(); onChange(); } }} />;
  return (
    <section className="glass panel">
      <div className="panel-top">
        <h2>{c.reports}</h2>
        <div className="seg" role="tablist">
          {Object.entries(c.reportStatus).map(([k, v]) => <button key={k} role="tab" aria-selected={status === k} className={status === k ? "active" : ""} onClick={() => setStatus(k)}>{v}</button>)}
        </div>
      </div>
      {items.map((r) => (
        <div key={r.id} className="report-row">
          <div className="grow">
            <div className="row"><span className="badge bad"><Flag size={11} /> {c.reportReasons[r.reason] ?? r.reason}</span><small className="muted">{r.user} · {new Date(r.created_at).toLocaleString("ru-RU")}</small></div>
            {r.message && <p className="report-msg">{r.message}</p>}
            <small className="muted"><MathText text={r.task_text.length > 160 ? r.task_text.slice(0, 160) + "…" : r.task_text} /></small>
          </div>
          <div className="row">
            <button className="btn sm ghost" onClick={() => open(r)}><Eye size={14} /> {c.reportOpen}</button>
            {r.status !== "fixed" && <button className="btn sm primary" onClick={() => setReport(r, "fixed")}><Check size={14} /> {c.reportFixed}</button>}
            {r.status !== "rejected" && <button className="btn sm ghost" onClick={() => setReport(r, "rejected")}><X size={14} /> {c.reportReject}</button>}
          </div>
        </div>
      ))}
      {!items.length && <p className="muted">{c.reportsEmpty}</p>}
    </section>
  );
}

function AiUsage() {
  const { t, locale } = useI18n();
  const c = t.content;
  const fail = useFail();
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Usage | null>(null);
  useEffect(() => { api<Usage>(`/admin/content/ai-usage?days=${days}`).then(setData).catch(fail); }, [days, fail]);
  const usd = (v: number) => v.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const num = (v: number) => v.toLocaleString(locale);
  const max = Math.max(0.0001, ...(data?.by_day ?? []).map((d) => d.cost_usd));
  return (
    <section className="glass panel">
      <div className="panel-top">
        <h2>{c.ai}</h2>
        <div className="seg" role="tablist">
          {[7, 30, 90].map((d) => <button key={d} role="tab" aria-selected={days === d} className={days === d ? "active" : ""} onClick={() => setDays(d)}>{c.usageDays(d)}</button>)}
        </div>
      </div>
      {data && (data.total.requests ? <>
        <div className="table-wrap">
          <table className="admin-table">
            <thead><tr><th></th><th>{c.usageRequests}</th><th>{c.usageTokens}</th><th>{c.usageCost}</th></tr></thead>
            <tbody>
              {data.by_kind.map((r) => <tr key={r.key}><td>{c.usageKinds[r.key] ?? r.key}</td><td>{num(r.requests)}</td><td>{num(r.prompt_tokens)} / {num(r.completion_tokens)}</td><td>{usd(r.cost_usd)}</td></tr>)}
              <tr className="total-row"><td><b>{c.usageTotal}</b></td><td><b>{num(data.total.requests)}</b></td><td><b>{num(data.total.prompt_tokens)} / {num(data.total.completion_tokens)}</b></td><td><b>{usd(data.total.cost_usd)}</b></td></tr>
            </tbody>
          </table>
        </div>
        <span className="panel-label mono">{c.usageByDay.toUpperCase()}</span>
        <div className="bars wide">
          {data.by_day.map((d) => (
            <div key={d.key} className="bar" title={`${d.key}: $${usd(d.cost_usd)} · ${d.requests}`}>
              <span style={{ height: `${Math.max(3, (d.cost_usd / max) * 100)}%` }} />
            </div>
          ))}
        </div>
      </> : <p className="muted">{c.usageEmpty}</p>)}
    </section>
  );
}
