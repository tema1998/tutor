import { motion } from "framer-motion";
import { Download, Eye, FileUp, Loader2, Plus, Trash2, Upload, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";
import { DifficultyMeter, Solution, TaskView } from "../components/TaskView";

type TopicA = { id: string; subject_id: string; title: string; position: number; tasks: number };
type Kind = "single" | "multiple" | "short";

export type Row = {
  number: string; topic: string; kind: Kind; text: string; image_url: string;
  options: string[]; answer: string[]; solution: string; points: number; source: string; is_published: boolean;
  img: "idle" | "loading" | "done" | "err"; preview: boolean; result?: { ok: boolean; error: string };
};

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
    img: /^https?:\/\//i.test(get(4)) ? "loading" : "idle", preview: false,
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
  const patch = (i: number, p: Partial<Row>) => setRows((rs) => rs?.map((r, j) => (j === i ? { ...r, ...p } : r)) ?? rs);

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
        <label className="csv-drop">
          <FileUp size={28} />
          <span>{c.csvDrop}</span>
          <small className="muted">{c.csvHint}</small>
          <input type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])} />
        </label>
      ) : (
        <>
          <p className="muted">{c.importRows(rows.length)}</p>
          {rows.map((r, i) => {
            const d = rowDifficulty(r.number);
            const part = rowPart(r.number);
            const isShort = r.kind === "short" || part === "B";
            return (
              <div key={i} className={`csv-row${r.result ? (r.result.ok ? " ok" : " bad") : ""}`}>
                <div className="csv-row-head">
                  <input className="select csv-num mono" value={r.number} maxLength={3} onChange={(e) => patch(i, { number: e.target.value.toUpperCase() })} />
                  {d > 0 && <DifficultyMeter value={d} />}
                  <button type="button" className={`btn sm ${r.preview ? "primary" : "ghost"}`} onClick={() => patch(i, { preview: !r.preview })}><Eye size={14} /> {c.preview}</button>
                  <button type="button" className="icon-btn" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={t.common.delete}><Trash2 size={15} /></button>
                </div>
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
                    <label className="field-label">{c.imageUrl}
                      <span className="row">
                        <input className="select grow" value={r.image_url} maxLength={500} onChange={(e) => patch(i, { image_url: e.target.value, img: /^https?:\/\//i.test(e.target.value) ? "loading" : "idle" })} />
                        {r.img === "loading" && <Loader2 size={15} className="spin" />}
                        {r.img === "done" && <span className="badge ok">B2</span>}
                        {r.img === "err" && <span className="badge">{c.imgErr}</span>}
                      </span>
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
            <button className="btn primary" disabled={busy || rows.some((r) => r.img === "loading")} onClick={submit}>
              {busy ? <Loader2 size={15} className="spin" /> : <Upload size={15} />} {c.importSubmit(rows.length)}
            </button>
            <button className="btn ghost" onClick={() => setRows(null)}>{c.csvOther}</button>
          </div>
        </>
      )}
    </motion.section>
  );
}
