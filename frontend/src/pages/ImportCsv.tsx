import { motion } from "framer-motion";
import { Download, Eye, FileImage, FileUp, Loader2, Plus, Sparkles, Trash2, Undo2, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";
import { ImageInput } from "../components/ImageInput";
import { DifficultyMeter, Solution, TaskView } from "../components/TaskView";

type TopicA = { id: string; subject_id: string; title: string; position: number; tasks: number };
type Kind = "single" | "multiple" | "short";

export type Row = {
  number: string; topic: string; kind: Kind; text: string; image_url: string;
  options: string[]; answer: string[]; solution: string; points: number; source: string; is_published: boolean;
  img: "idle" | "loading" | "done" | "err"; preview: boolean; result?: { ok: boolean; error: string };
  ai?: "loading" | "err"; aiInfo?: AiInfo; orig?: Pick<Row, AiField>;
  skills: string[]; difficulty?: number; option_notes: string[]; ai_meta?: Record<string, unknown>;
  figure_note?: string; notes?: string[]; answer_raw?: string[]; cont?: boolean;
};

type ParsedTask = {
  kind: Kind; text: string; options: string[]; answer: string[]; answer_raw: string[];
  solution: string; source: string; label: string; figure_note: string; continues_previous: boolean;
  image_url: string; notes: string[];
};
type CompleteOut = {
  kind: Kind; answer: string[]; solution: string; topic: string; skills: string[]; difficulty: number;
  option_notes: string[]; status: AiStatus; answer_ai: boolean; claimed: string; ai_answer: string;
  solver: string; notes: string[]; meta: Record<string, unknown>;
};

/** 1-based option numbers («3», «1, 4», «14») → 0-based indices, like the backend's `_choice`.
    Without options (part B) — the first number in the raw text. */
const mapAnswer = (raw: string[], n: number) => {
  if (!n) { const m = /\d+(?:[.,]\d+)?/.exec(raw.join(" ")); return m ? [m[0]] : []; }
  let tokens = raw.flatMap((a) => a.match(/\d+/g) ?? []);
  if (tokens.length === 1 && tokens[0].length > 1 && [...tokens[0]].every((ch) => +ch >= 1 && +ch <= Math.min(n, 9)))
    tokens = [...tokens[0]];
  const idx = [...new Set(tokens.map((x) => +x - 1))].sort((a, b) => a - b).filter((i) => i >= 0 && i < n);
  return idx.length ? idx.map(String) : [];
};

type AiStatus = "ok" | "mismatch" | "unchecked";
type AiImage = "none" | "keep" | "plot" | "manual";
type AiInfo = {
  status: AiStatus; claimed: string; computed: string; solver: string; notes: string[]; changes: string;
  image_strategy: AiImage; image_note: string; option_notes: string[];
};
type AiOut = AiInfo & {
  kind: Kind; text: string; options: string[]; answer: string[]; solution: string; image_url: string;
  topic: string; skills: string[]; difficulty: number; meta: Record<string, unknown>;
};
type AiField = "kind" | "text" | "image_url" | "options" | "answer" | "solution" | "source" | "img" | "topic" | "skills" | "difficulty" | "option_notes" | "ai_meta";
const AI_FIELDS: AiField[] = ["kind", "text", "image_url", "options", "answer", "solution", "source", "img", "topic", "skills", "difficulty", "option_notes", "ai_meta"];
const pick = (r: Row) => Object.fromEntries(AI_FIELDS.map((k) => [k, r[k]])) as Pick<Row, AiField>;

const PART_LEN: Record<string, number> = { A: 18, B: 12 };
export const rowDifficulty = (number: string) => {
  const m = /^([AB])(\d{1,2})$/i.exec(number.trim());
  if (!m || !+m[2]) return 0;
  const third = PART_LEN[m[1].toUpperCase()] / 3;
  const n = +m[2];
  return n <= third ? 1 : n <= 2 * third ? 2 : 3;
};
const rowPart = (number: string) => (/^([AB])/i.exec(number.trim())?.[1] ?? "A").toUpperCase();

export const CSV_TEMPLATE =
  "number;topic;kind;text;image_url;options;answer;solution;points;source\n" +
  'A3;Квадратные уравнения;single;"Решите уравнение: $x^2 - 5x + 6 = 0$ и выберите меньший корень.";;"0|1|2|3";"3";"По теореме Виета корни 2 и 3, меньший — 2.";1;"ЦТ-2024"\n' +
  'B9;Логарифмы;short;"Найдите значение выражения $\\log_2 32$.";;;"5";"$\\log_2 32 = \\log_2 2^5 = 5$.";1;"ЦТ-2023"\n';

/** Quote-aware CSV parser: auto-detects `;` or `,`, supports "" escapes and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const delim = (text.split("\n", 1)[0].match(/;/g) ?? []).length >= 3 ? ";" : ",";
  const push = () => { row.push(cell); cell = ""; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) push();
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; push(); rows.push(row); row = []; }
    else cell += ch;
  }
  push();
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

function toRow(cols: string[]): Row {
  const get = (i: number) => (cols[i] ?? "").trim();
  const kind = (["single", "multiple", "short"].includes(get(2)) ? get(2) : rowPart(get(0)) === "B" ? "short" : "single") as Kind;
  return {
    number: get(0).toUpperCase(), topic: get(1), kind, text: get(3), image_url: get(4),
    options: get(5).split("|").map((s) => s.trim()).filter(Boolean),
    answer: get(6).split("|").map((s) => s.trim()).filter(Boolean)
      .map((a) => (kind === "short" ? a : String(+a - 1))), // CSV answers are 1-based option numbers
    solution: get(7), points: Math.min(10, Math.max(1, +get(8) || 1)), source: get(9), is_published: false,
    img: /^https?:\/\//i.test(get(4)) ? "loading" : "idle", preview: false, skills: [], option_notes: [],
  };
}

export default function ImportCsv({ subject, topics, onClose }: { subject: string; topics: TopicA[]; onClose: (changed: boolean) => void }) {
  const { t } = useI18n();
  const c = t.content;
  const toast = useToast();
  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : t.common.error, "err");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [newTopic, setNewTopic] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState("");
  const [aiAll, setAiAll] = useState(false);
  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs?.map((r, j) => (j === i ? { ...r, ...p } : r)) ?? rs);
  const [parsing, setParsing] = useState<{ done: number; total: number; phase: "pages" | "tasks" } | null>(null);
  const [withSols, setWithSols] = useState(true);
  const acc = useRef<Row[]>([]);
  const numRef = useRef({ A: 0, B: 0 });

  const parsedToRow = (p: ParsedTask): Row => {
    const part = p.options.length ? "A" : "B";
    return {
      number: part + ++numRef.current[part as "A" | "B"], topic: "", kind: p.kind, text: p.text, image_url: p.image_url,
      options: p.options, answer: p.answer, solution: p.solution, points: 1,
      source: p.source || (p.label ? `№ ${p.label}` : ""), is_published: false,
      img: p.image_url ? "done" : "idle", preview: false, skills: [], option_notes: [],
      figure_note: p.figure_note, notes: p.notes, answer_raw: p.answer_raw, cont: p.continues_previous,
    };
  };

  const addParsed = (tasks: ParsedTask[]) => {
    for (const p of tasks) {
      const r = parsedToRow(p);
      const last = acc.current[acc.current.length - 1];
      if (r.cont && last) { // a task split by a page break — glue the fragment to it
        last.text = [last.text, r.text].filter(Boolean).join("\n");
        last.solution = [last.solution, r.solution].filter(Boolean).join("\n");
        last.figure_note = [last.figure_note, r.figure_note].filter(Boolean).join("\n");
        if (r.options.length) {
          last.options = [...last.options, ...r.options];
          if (r.kind !== "short") last.kind = r.kind;
        }
        if (!last.answer.length) last.answer = last.options.length && r.answer_raw?.length ? mapAnswer(r.answer_raw, last.options.length) : r.answer;
        if (!last.image_url && r.image_url) { last.image_url = r.image_url; last.img = "done"; }
        else if (r.image_url) last.notes = [...(last.notes ?? []), c.parseSecondFigure];
        last.notes = [...(last.notes ?? []), ...(r.notes ?? [])];
      } else acc.current.push(r);
    }
    setRows([...acc.current]);
  };

  // completion: the AI solves each parsed task — fills a missing answer (blind-checked), solution, topic
  const completeRow = async (i: number, r: Row) => {
    patch(i, { ai: "loading" });
    try {
      const res = await api<CompleteOut>("/admin/content/tasks/ai-complete", { body: {
        subject_id: subject, kind: r.kind, text: r.text, options: r.options, answer: r.answer,
        solution: r.solution, figure_note: r.figure_note ?? "", topic: r.topic === "__new" ? "" : r.topic,
      } });
      const known = topics.find((x) => x.title.toLowerCase() === res.topic.trim().toLowerCase());
      if (res.topic && !known) setNewTopic((m) => ({ ...m, [i]: res.topic }));
      patch(i, {
        ai: undefined, kind: res.kind, answer: res.answer, solution: res.solution || r.solution,
        topic: known ? known.title : res.topic ? "__new" : r.topic, skills: res.skills, difficulty: res.difficulty,
        option_notes: res.option_notes, ai_meta: res.meta,
        aiInfo: { status: res.status, claimed: res.claimed, computed: "", solver: res.solver,
                  notes: [...(r.notes ?? []), ...(res.answer_ai ? [c.aiAnswerMade] : []), ...res.notes],
                  changes: "", image_strategy: r.image_url ? "keep" : "none", image_note: "", option_notes: res.option_notes },
      });
      return true;
    } catch (e) { patch(i, { ai: "err" }); fail(e); return false; }
  };

  const completeAll = async () => {
    setAiAll(true);
    const queue = acc.current.map((r, i) => ({ r, i })).filter((x) => !x.r.result?.ok);
    setParsing({ done: 0, total: queue.length, phase: "tasks" });
    const worker = async () => { for (let x = queue.shift(); x; x = queue.shift()) { await completeRow(x.i, x.r); setParsing((p) => p && { ...p, done: p.done + 1 }); } };
    await Promise.all([worker(), worker()]);
    setAiAll(false);
    setParsing(null);
  };

  const loadScan = async (f: File) => {
    setParsing({ done: 0, total: 0, phase: "pages" });
    try {
      const up = await api<{ file_id: string; pages: number }>("/admin/content/tasks/parse-file", { blob: f });
      numRef.current = { A: 0, B: 0 };
      acc.current = [];
      setRows([]);
      let failed = 0;
      for (let n = 1; n <= up.pages; n++) {
        setParsing({ done: n - 1, total: up.pages, phase: "pages" });
        try {
          const res = await api<{ tasks: ParsedTask[] }>(
            `/admin/content/tasks/parse-file/${up.file_id}/pages/${n}?subject_id=${encodeURIComponent(subject)}&solutions=${withSols}`,
            { method: "POST" });
          addParsed(res.tasks);
        } catch (e) { failed++; fail(e); }
      }
      setParsing(null);
      if (!acc.current.length) { setRows(null); toast(c.parseEmpty, "err"); return; }
      if (failed) toast(c.parsePageFailed(failed), "err");
      await completeAll();
    } catch (e) { fail(e); setParsing(null); setRows(null); }
  };

  // AI: turn a borrowed task into an independent one (new plot and numbers, verified answer, redrawn graph)
  const rewrite = async (i: number, r: Row) => {
    patch(i, { ai: "loading" });
    try {
      const isShort = r.kind === "short" || rowPart(r.number) === "B";
      const res = await api<AiOut>("/admin/content/tasks/ai-rewrite", { body: {
        subject_id: subject, topic: r.topic === "__new" ? "" : r.topic, part: rowPart(r.number), kind: isShort ? "short" : r.kind,
        text: r.text, image_url: r.image_url, options: isShort ? [] : r.options, answer: r.answer, solution: r.solution, hint: hint.trim(),
      } });
      const known = topics.find((x) => x.title.toLowerCase() === res.topic.trim().toLowerCase());
      if (res.topic && !known) setNewTopic((m) => ({ ...m, [i]: res.topic }));
      setRows((rs) => rs?.map((x, j) => (j !== i ? x : {
        ...x, orig: x.orig ?? pick(x), ai: undefined, aiInfo: res, result: undefined, preview: true,
        kind: res.kind, text: res.text, options: res.options, answer: res.answer, solution: res.solution,
        image_url: res.image_url, img: res.image_url ? "done" : "idle", source: c.aiSource,
        topic: known ? known.title : res.topic ? "__new" : x.topic, skills: res.skills, difficulty: res.difficulty,
        option_notes: res.option_notes, ai_meta: res.meta,
      })) ?? rs);
      return true;
    } catch (e) {
      patch(i, { ai: "err" });
      fail(e);
      return false;
    }
  };

  const rewriteAll = async () => {
    if (!rows || aiAll) return;
    setAiAll(true);
    const queue = rows.map((r, i) => ({ r, i })).filter((x) => !x.r.aiInfo && !x.r.result?.ok);
    const total = queue.length;
    let ok = 0;
    const worker = async () => { for (let x = queue.shift(); x; x = queue.shift()) if (await rewrite(x.i, x.r)) ok++; };
    await Promise.all([worker(), worker()]);
    setAiAll(false);
    toast(c.aiDone(ok, total), ok === total ? "ok" : "err");
  };

  const undo = (i: number) =>
    setRows((rs) => rs?.map((x, j) => (j !== i || !x.orig ? x : { ...x, ...x.orig, orig: undefined, aiInfo: undefined, ai: undefined })) ?? rs);

  const loadFile = async (f: File) => {
    const parsed = parseCsv(await f.text());
    const head = parsed[0]?.map((s) => s.trim().toLowerCase()) ?? [];
    const data = head[0] === "number" ? parsed.slice(1) : parsed;
    const rs = data.filter((r) => r.some((s) => s.trim())).map(toRow);
    if (!rs.length) { toast(c.csvEmpty, "err"); return; }
    setRows(rs);
  };

  // re-upload external images to B2
  useEffect(() => {
    rows?.forEach((r, i) => {
      if (r.img !== "loading") return;
      api<{ url: string }>("/admin/content/tasks/import-image", { body: { url: r.image_url } })
        .then((res) => patch(i, { image_url: res.url, img: "done" }))
        .catch(() => patch(i, { img: "err" }));
    });
  }, [rows]);

  const submit = async () => {
    if (!rows || busy) return;
    setBusy(true);
    try {
      const pending = rows.map((r, i) => ({ r, i })).filter((x) => !x.r.result?.ok);
      const items = pending.map(({ r, i }) => ({
        number: r.number, topic: r.topic === "__new" ? (newTopic[i] ?? "").trim() : r.topic,
        kind: rowPart(r.number) === "B" ? "short" : r.kind, text: r.text, image_url: r.image_url,
        options: r.kind === "short" || rowPart(r.number) === "B" ? [] : r.options,
        answer: r.answer, solution: r.solution, points: r.points, source: r.source, is_published: r.is_published,
        skills: r.skills, difficulty: r.difficulty ?? null, option_notes: r.option_notes.length === r.options.length ? r.option_notes : [],
        ai_meta: r.ai_meta ?? {}, origin: r.aiInfo ? "ai" : "import",
      }));
      const res = await api<{ index: number; ok: boolean; error: string }[]>("/admin/content/tasks/import", { body: { subject_id: subject, items } });
      setRows(rows.map((r, i) => {
        const p = pending.findIndex((x) => x.i === i);
        return p < 0 ? r : { ...r, result: res.find((x) => x.index === p) ?? { ok: false, error: t.common.error } };
      }));
      const ok = res.filter((x) => x.ok).length;
      toast(c.importDone(ok, res.length), ok ? "ok" : "err");
      if (ok === res.length) onClose(true);
    } catch (e) { fail(e); }
    finally { setBusy(false); }
  };

  const template = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\uFEFF" + CSV_TEMPLATE], { type: "text/csv" }));
    a.download = "tasks-template.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const topicOf = (i: number, r: Row) => (r.topic === "__new" ? (newTopic[i] ?? "").trim() : r.topic);

  // Ctrl+V a screenshot on the start screen — same as picking the file
  useEffect(() => {
    if (rows !== null || parsing) return;
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/") || x.type === "application/pdf");
      if (f) { e.preventDefault(); loadScan(f); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, parsing]);

  return (
    <motion.section className="glass panel" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="panel-top">
        <h2>{c.importCsv}</h2>
        <div className="row">
          <button type="button" className="btn sm ghost" onClick={template}><Download size={14} /> {c.csvTemplate}</button>
          <button type="button" className="icon-btn" onClick={() => onClose(false)} aria-label={t.common.cancel}><X size={17} /></button>
        </div>
      </div>
      {!rows ? (
        <div className="csv-grid">
          <label className="csv-drop">
            <FileUp size={28} />
            <span>{c.csvDrop}</span>
            <small className="muted">{c.csvHint}</small>
            <input type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])} />
          </label>
          <label className="csv-drop">
            <FileImage size={28} />
            <span>{c.scanDrop}</span>
            <small className="muted">{c.scanHint}</small>
            {parsing ? <small className="muted"><Loader2 size={12} className="spin" /> {c.scanUploading}</small> : null}
            <input type="file" accept="image/*,.pdf,application/pdf" hidden disabled={!!parsing}
              onChange={(e) => e.target.files?.[0] && loadScan(e.target.files[0])} />
          </label>
          <label className="check scan-sols"><input type="checkbox" checked={withSols} onChange={(e) => setWithSols(e.target.checked)} /><span>{c.scanSols}</span></label>
        </div>
      ) : (
        <>
          {parsing && (
            <p className="muted"><Loader2 size={13} className="spin" /> {parsing.phase === "pages" ? c.scanWorking(Math.min(parsing.done + 1, parsing.total), parsing.total) : c.scanCompleting(parsing.done, parsing.total)}</p>
          )}
          <p className="muted">{c.importRows(rows.length)}</p>
          <div className="ai-bar">
            <input className="select grow" value={hint} maxLength={500} placeholder={c.aiHint} onChange={(e) => setHint(e.target.value)} />
            <button type="button" className="btn sm primary" disabled={aiAll || rows.some((r) => r.ai === "loading")} onClick={rewriteAll}>
              {aiAll ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {c.aiRewriteAll(rows.filter((r) => !r.aiInfo && !r.result?.ok).length)}
            </button>
          </div>
          <small className="muted">{c.aiAbout}</small>
          {rows.map((r, i) => {
            const d = r.difficulty ?? rowDifficulty(r.number);
            const part = rowPart(r.number);
            const isShort = r.kind === "short" || part === "B";
            return (
              <div key={i} className={`csv-row${r.result ? (r.result.ok ? " ok" : " bad") : ""}`}>
                <div className="csv-row-head">
                  <input className="select csv-num mono" value={r.number} maxLength={3} onChange={(e) => patch(i, { number: e.target.value.toUpperCase() })} />
                  {d > 0 && <DifficultyMeter value={d} />}
                  <button type="button" className="btn sm ghost" disabled={r.ai === "loading" || aiAll} onClick={() => rewrite(i, r)}>
                    {r.ai === "loading" ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {r.aiInfo ? c.aiAgain : c.aiRewrite}
                  </button>
                  {r.orig && <button type="button" className="btn sm ghost" disabled={r.ai === "loading"} onClick={() => undo(i)}><Undo2 size={14} /> {c.aiUndo}</button>}
                  <button type="button" className={`btn sm ${r.preview ? "primary" : "ghost"}`} onClick={() => patch(i, { preview: !r.preview })}><Eye size={14} /> {c.preview}</button>
                  <button type="button" className="icon-btn" disabled={r.ai === "loading" || aiAll} onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={t.common.delete}><Trash2 size={15} /></button>
                </div>
                {r.ai === "loading" && <p className="muted"><Loader2 size={12} className="spin" /> {c.aiWorking}</p>}
                {r.aiInfo && (
                  <div className={`ai-info ${r.aiInfo.status}`}>
                    <strong>{c.aiStatus[r.aiInfo.status]}</strong>
                    <small className="muted">{c.aiCheck(r.aiInfo.claimed, r.aiInfo.computed, r.aiInfo.solver)} · {c.aiImage[r.aiInfo.image_strategy]}</small>
                    {r.aiInfo.changes && <span>{r.aiInfo.changes}</span>}
                    {r.aiInfo.notes.map((n, k) => <span key={k} className="csv-err">{n}</span>)}
                    {r.aiInfo.image_note && <span><b>{c.aiDraw}:</b> {r.aiInfo.image_note}</span>}
                    {r.aiInfo.option_notes.some(Boolean) && (
                      <details><summary>{c.aiOptionNotes}</summary>
                        <ol>{r.aiInfo.option_notes.map((n, k) => <li key={k}>{n}</li>)}</ol>
                      </details>
                    )}
                  </div>
                )}
                {r.result && !r.result.ok && <p className="csv-err">{r.result.error}</p>}
                {r.result?.ok && <p className="csv-ok">{c.importedOk}</p>}
                {r.preview ? (
                  <div className="preview-box">
                    <TaskView task={{ id: `row-${i}`, subject_id: subject, topic_id: null, topic: topicOf(i, r), part, kind: isShort ? "short" : r.kind, text: r.text, image_url: r.image_url, options: isShort ? [] : r.options, points: r.points, difficulty: d || 1 }} value={[]} correct={r.answer} />
                    <Solution text={r.solution} />
                  </div>
                ) : (
                  <>
                    <div className="form-grid">
                      <label className="field-label">{c.topic}
                        <select className="select" value={r.topic === "__new" || topics.some((x) => x.title === r.topic) || !r.topic ? r.topic : "__new"}
                          onChange={(e) => patch(i, { topic: e.target.value })}>
                          <option value="">{c.noTopic}</option>
                          {topics.map((x) => <option key={x.id} value={x.title}>{x.title}</option>)}
                          <option value="__new">{c.newTopic}…</option>
                        </select>
                      </label>
                      {r.topic === "__new" && (
                        <label className="field-label">{c.newTopic}
                          <input className="select" value={newTopic[i] ?? ""} maxLength={200} onChange={(e) => setNewTopic({ ...newTopic, [i]: e.target.value })} />
                        </label>
                      )}
                      {part === "A" && (
                        <label className="field-label">{c.kind}
                          <select className="select" value={r.kind} onChange={(e) => patch(i, { kind: e.target.value as Kind, answer: [] })}>
                            {Object.entries(c.kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                          </select>
                        </label>
                      )}
                      <label className="field-label">{c.points}
                        <input className="select" type="number" min={1} max={10} value={r.points} onChange={(e) => patch(i, { points: +e.target.value || 1 })} />
                      </label>
                    </div>
                    <label className="field-label">{c.text}
                      <textarea className="text-area" rows={3} required maxLength={10000} value={r.text} onChange={(e) => patch(i, { text: e.target.value })} />
                    </label>
                    <label className="field-label">{c.skills}
                      <input className="select" value={r.skills.join(", ")} maxLength={500}
                        onChange={(e) => patch(i, { skills: e.target.value.split(",").map((s) => s.trimStart()) })}
                        onBlur={() => patch(i, { skills: r.skills.map((s) => s.trim()).filter(Boolean) })} />
                    </label>
                    <label className="field-label">{c.imageUrl}
                      <ImageInput value={r.image_url} onChange={(url) => patch(i, { image_url: url, img: url ? "done" : "idle" })} />
                      {r.img === "loading" && <small className="muted"><Loader2 size={11} className="spin" /> {c.imgLoading}</small>}
                      {r.img === "err" && <small className="csv-err">{c.imgErr}</small>}
                    </label>
                    {isShort ? (
                      <label className="field-label">{c.answers}
                        <input className="select" value={r.answer.join("; ")} maxLength={500} onChange={(e) => patch(i, { answer: e.target.value.split(";").map((s) => s.trim()).filter(Boolean) })} />
                      </label>
                    ) : (
                      <div className="option-editor">
                        <span className="field-label">{c.options} · <span className="muted">{c.correctMark}</span></span>
                        {r.options.map((o, oi) => (
                          <div className="option-edit" key={oi}>
                            <input type={r.kind === "single" ? "radio" : "checkbox"} name={`c${i}`} checked={r.answer.includes(String(oi))}
                              onChange={() => patch(i, { answer: r.kind === "single" ? [String(oi)] : r.answer.includes(String(oi)) ? r.answer.filter((a) => a !== String(oi)) : [...r.answer, String(oi)].sort() })} aria-label={c.correctMark} />
                            <input className="select grow" value={o} placeholder={c.option(oi + 1)} maxLength={1000}
                              onChange={(e) => patch(i, { options: r.options.map((x, j) => (j === oi ? e.target.value : x)) })} />
                            <button type="button" className="icon-btn sm-btn" disabled={r.options.length <= 2} aria-label={t.common.delete}
                              onClick={() => patch(i, { options: r.options.filter((_, j) => j !== oi), answer: r.answer.filter((a) => a !== String(oi)).map((a) => (+a > oi ? String(+a - 1) : a)) })}><X size={14} /></button>
                          </div>
                        ))}
                        {r.options.length < 10 && <button type="button" className="btn sm ghost" onClick={() => patch(i, { options: [...r.options, ""] })}><Plus size={14} /> {c.addOption}</button>}
                      </div>
                    )}
                    <label className="field-label">{c.solution}
                      <textarea className="text-area" rows={3} maxLength={20000} value={r.solution} onChange={(e) => patch(i, { solution: e.target.value })} />
                    </label>
                    <div className="form-grid">
                      <label className="field-label">{c.source}
                        <input className="select" value={r.source} maxLength={200} onChange={(e) => patch(i, { source: e.target.value })} />
                      </label>
                      <label className="check"><input type="checkbox" checked={r.is_published} onChange={(e) => patch(i, { is_published: e.target.checked })} /><span>{c.publish}</span></label>
                    </div>
                  </>
                )}
              </div>
            );
          })}
          <div className="row">
            <button className="btn primary" disabled={busy || aiAll || rows.some((r) => r.img === "loading" || r.ai === "loading")} onClick={submit}>
              {busy ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} {c.importSubmit(rows.length)}
            </button>
            <button className="btn ghost" onClick={() => setRows(null)}>{c.csvOther}</button>
          </div>
        </>
      )}
    </motion.section>
  );
}
