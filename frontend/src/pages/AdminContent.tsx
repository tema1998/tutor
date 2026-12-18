import { motion } from "framer-motion";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Eye, FileUp, Plus, Save, Search, Shuffle, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { Field } from "../components/bits";
import { ImageInput } from "../components/ImageInput";
import { MathText } from "../components/MathText";
import { Solution, TaskView } from "../components/TaskView";
import { useI18n } from "../i18n";
import ImportCsv from "./ImportCsv";
import { useToast } from "../toast";

type SubjectA = { id: string; name: string; position: number; exam_minutes: number; is_active: boolean; tasks: number; published: number; variants: number };
type TopicA = { id: string; subject_id: string; title: string; position: number; tasks: number };
type TaskA = {
  id: string; subject_id: string; topic_id: string | null; part: "A" | "B"; kind: "single" | "multiple" | "short"; text: string;
  image_url: string; options: string[]; answer: string[]; solution: string; difficulty: number; points: number; source: string; is_published: boolean;
};
type VariantA = { id: string; subject_id: string; title: string; description: string; minutes: number; task_ids: string[]; is_published: boolean; sessions: number };

const PAGE = 20;
const blank = (subject_id: string, topic_id: string | null): Omit<TaskA, "id"> => ({
  subject_id, topic_id, part: "A", kind: "single", text: "", image_url: "", options: ["", "", "", "", ""], answer: [],
  solution: "", difficulty: 1, points: 1, source: "", is_published: false,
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
  const [tab, setTab] = useState<"tasks" | "variants" | "topics">("tasks");
  const loadSubjects = useCallback(() => api<SubjectA[]>("/admin/content/subjects").then((r) => { setSubjects(r); setSubject((s) => s || r[0]?.id || ""); }).catch(fail), [fail]);
  const loadTopics = useCallback(() => { if (subject) api<TopicA[]>(`/admin/content/topics?subject_id=${subject}`).then(setTopics).catch(fail); }, [subject, fail]);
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
          {(["tasks", "variants", "topics"] as const).map((k) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "active" : ""} onClick={() => setTab(k)}>{c[k]}</button>)}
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
    </div>
  );
}

function Tasks({ subject, topics, onChange }: { subject: string; topics: TopicA[]; onChange: () => void }) {
  const { t } = useI18n();
  const c = t.content;
  const fail = useFail();
  const [filter, setFilter] = useState({ topic: "", part: "", status: "", q: "" });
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
    api<{ items: TaskA[]; total: number }>(`/admin/content/tasks?${qs}`).then((r) => { setItems(r.items); setTotal(r.total); }).catch(fail);
  }, [subject, filter.topic, filter.part, filter.status, query, page, fail]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const x = setTimeout(() => { setPage(0); setQuery(filter.q.trim()); }, 300); return () => clearTimeout(x); }, [filter.q]);
  const topicName = Object.fromEntries(topics.map((x) => [x.id, x.title]));
  const pages = Math.max(1, Math.ceil(total / PAGE));

  if (importing) return <ImportCsv subject={subject} topics={topics} onClose={(changed) => { setImporting(false); if (changed) { load(); onChange(); } }} />;
  if (editing) return <TaskEditor task={editing} topics={topics} onClose={(changed) => { setEditing(null); if (changed) { load(); onChange(); } }} />;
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
        <button className="btn sm ghost" onClick={() => setImporting(true)}><FileUp size={15} /> {c.importCsv}</button>
        <button className="btn sm primary" onClick={() => setEditing(blank(subject, filter.topic && filter.topic !== "none" ? filter.topic : null))}><Plus size={15} /> {c.newTask}</button>
      </div>
      <div className="table-wrap">
        <table className="admin-table task-table">
          <tbody>
            {items.map((x) => (
              <tr key={x.id} className={x.is_published ? "" : "off"} onClick={() => setEditing(x)}>
                <td className="mono">{x.part}</td>
                <td className="task-cell"><b><MathText text={x.text.length > 140 ? x.text.slice(0, 140) + "…" : x.text} /></b><small>{x.topic_id ? topicName[x.topic_id] : c.noTopic} · {c.kinds[x.kind]}</small></td>
                <td>{x.is_published ? <span className="badge ok">{c.published}</span> : <span className="badge">{c.draft}</span>}</td>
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

function TaskEditor({ task, topics, onClose }: { task: TaskA | Omit<TaskA, "id">; topics: TopicA[]; onClose: (changed: boolean) => void }) {
  const { t } = useI18n();
  const c = t.content;
  const toast = useToast();
  const fail = useFail();
  const [f, setF] = useState(task);
  const [shortText, setShortText] = useState(task.kind === "short" ? task.answer.join("; ") : "");
  const [preview, setPreview] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const id = "id" in task ? task.id : null;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const body = () => ({ ...f, answer: f.kind === "short" ? shortText.split(";").map((s) => s.trim()).filter(Boolean) : f.answer, options: f.kind === "short" ? [] : f.options });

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
          <button type="button" className="icon-btn" onClick={() => onClose(false)} aria-label={t.common.cancel}><X size={17} /></button>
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
                <button type="button" className="icon-btn sm-btn" disabled={f.options.length <= 2} aria-label={t.common.delete}
                  onClick={() => setF({ ...f, options: f.options.filter((_, j) => j !== i), answer: f.answer.filter((a) => a !== String(i)).map((a) => (+a > i ? String(+a - 1) : a)) })}><X size={14} /></button>
              </div>
            ))}
            {f.options.length < 10 && <button type="button" className="btn sm ghost" onClick={() => set("options", [...f.options, ""])}><Plus size={14} /> {c.addOption}</button>}
          </div>
        )}
        <label className="field-label">{c.solution}<textarea className="text-area" rows={4} maxLength={20000} value={f.solution} onChange={(e) => set("solution", e.target.value)} /></label>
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
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); toast(c.saved); onChange(); } catch (e) { fail(e); } };

  return (
    <div className="cols">
      <section className="glass panel">
        <div className="panel-top"><h2>{c.topics}</h2><span className="progress-count">{topics.length}</span></div>
        {topics.map((x) => (
          <div className="topic-row" key={x.id}>
            <input className="select grow" value={edits[x.id] ?? x.title} maxLength={200} onChange={(e) => setEdits({ ...edits, [x.id]: e.target.value })} />
            <small className="muted">{c.count(x.tasks)}</small>
            {edits[x.id] !== undefined && edits[x.id] !== x.title && <button className="icon-btn sm-btn" aria-label={t.common.save}
              onClick={() => run(async () => { await api(`/admin/content/topics/${x.id}`, { method: "PATCH", body: { title: edits[x.id] } }); setEdits(({ [x.id]: _, ...rest }) => rest); })}><Save size={14} /></button>}
            {confirmId === x.id
              ? <><button className="btn sm danger-btn" onClick={() => run(() => api(`/admin/content/topics/${x.id}`, { method: "DELETE" }).then(() => setConfirmId(null)))}>{t.common.delete}</button><button className="btn sm ghost" onClick={() => setConfirmId(null)}>{t.common.cancel}</button></>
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
      </section>
    </div>
  );
}
