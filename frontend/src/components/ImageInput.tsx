import { Check, Clipboard, Loader2, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

type Props = {
  value: string;
  onChange: (url: string) => void;
  onExternal?: (url: string) => void; // extra hook (e.g. mark img status in import rows)
};

/** Image field: URL input (external links are re-uploaded to B2) + paste (Ctrl+V) + drag & drop of image files. */
export function ImageInput({ value, onChange, onExternal }: Props) {
  const { t } = useI18n();
  const c = t.content;
  const toast = useToast();
  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : t.common.error, "err");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = async (file: Blob) => {
    setBusy(true);
    try { onChange((await api<{ url: string }>("/admin/content/tasks/upload-image", { blob: file })).url); }
    catch (e) { fail(e); }
    finally { setBusy(false); }
  };

  const link = async (url: string) => {
    onChange(url);
    if (!/^https?:\/\//i.test(url) || url.startsWith("/api/")) return;
    setBusy(true);
    onExternal?.("");
    try { onChange((await api<{ url: string }>("/admin/content/tasks/import-image", { body: { url } })).url); }
    catch (e) { onExternal?.(url); fail(e); }
    finally { setBusy(false); }
  };

  const paste = (e: React.ClipboardEvent) => {
    const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
    if (f) { e.preventDefault(); upload(f); }
  };

  const drop = (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/"));
    if (f) upload(f);
  };

  return (
    <div className={`img-input${over ? " over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)} onDrop={drop}>
      <div className="row">
        <input className="select grow" value={value} maxLength={500} placeholder={c.imageUrl}
          onChange={(e) => link(e.target.value.trim())} onPaste={paste} disabled={busy} />
        {busy ? <Loader2 size={15} className="spin" /> :
          value ? <span className="badge ok"><Check size={12} /></span> :
            <button type="button" className="icon-btn" title={c.imagePick} onClick={() => fileRef.current?.click()}><Upload size={15} /></button>}
        {value && <button type="button" className="icon-btn" aria-label={t.common.delete} onClick={() => onChange("")}><Trash2 size={15} /></button>}
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden
          onChange={(e) => { if (e.target.files?.[0]) upload(e.target.files[0]); e.target.value = ""; }} />
      </div>
      {value ? <img className="img-thumb" src={value} alt="" /> :
        <small className="muted"><Clipboard size={11} /> {c.imageHint}</small>}
    </div>
  );
}
