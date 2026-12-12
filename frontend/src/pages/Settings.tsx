import { motion } from "framer-motion";
import { Download, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError, setToken, type User } from "../api";
import { useAuth } from "../auth";
import { Field } from "../components/bits";
import NotificationPrefs from "../components/NotificationPrefs";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

export default function Settings() {
  const { user, setUser } = useAuth();
  const { t } = useI18n();
  const s = t.settings, c = t.common;
  const toast = useToast();
  const [name, setName] = useState(user!.full_name);
  const [pw, setPw] = useState({ current_password: "", new_password: "" });
  const [em, setEm] = useState({ new_email: "", password: "" });
  const [sentTo, setSentTo] = useState("");
  const [delPw, setDelPw] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const run = async (fn: () => Promise<void>, ok?: string) => {
    try { await fn(); if (ok) toast(ok); } catch (e) { toast(e instanceof ApiError ? e.message : c.error, "err"); }
  };

  const uploadAvatar = (file: File) => run(async () => {
    setBusy(true);
    try {
      const img = await createImageBitmap(file);
      const size = Math.min(img.width, img.height, 256);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const side = Math.min(img.width, img.height);
      canvas.getContext("2d")!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.88));
      if (!blob) throw new ApiError(400, s.imageFailed);
      setUser(await api<User>("/me/avatar", { method: "PUT", blob }));
    } finally { setBusy(false); }
  }, s.photoUpdated);

  const removeAvatar = () => run(async () => {
    setBusy(true);
    try { setUser(await api<User>("/me/avatar", { method: "DELETE" })); } finally { setBusy(false); }
  }, s.photoRemoved);

  const exportData = () => run(async () => {
    const data = await api("/me/export");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = "my-data.json";
    a.click();
    URL.revokeObjectURL(a.href);
  });

  return (
    <>
      <div className="page-head"><span className="eyebrow">{s.eyebrow}</span><h1>{s.title}</h1><p className="muted">{s.lead}</p></div>
      <div className="cols">
        <motion.form className="glass panel" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
          onSubmit={(e) => { e.preventDefault(); run(async () => setUser(await api<User>("/me", { method: "PATCH", body: { full_name: name } })), s.profileSaved); }}>
          <span className="panel-label mono">{s.personal}</span><h3>{s.profile}</h3>
          <div className="avatar-row">
            {user!.avatar_url ? <img className="avatar-lg" src={user!.avatar_url} alt="" referrerPolicy="no-referrer" /> : <span className="avatar avatar-lg">{(user!.full_name || user!.email || user!.username || "?").slice(0, 2).toUpperCase()}</span>}
            <div>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadAvatar(f); }} />
              <div className="row"><button type="button" className="btn sm glass-btn" disabled={busy} onClick={() => fileRef.current?.click()}><Upload size={15} /> {busy ? s.uploading : s.upload}</button>
                {user!.avatar_url && <button type="button" className="btn sm ghost" disabled={busy} onClick={removeAvatar}>{c.delete}</button>}</div>
              <small className="muted">{s.photoHint}</small>
            </div>
          </div>
          <Field label={user!.email ? c.email : c.login} value={user!.email ?? user!.username ?? ""} disabled readOnly />
          <Field label={s.name} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          {!user!.parent_id && <>
            <small className="muted">{s.role}</small>
            <div className="seg" role="radiogroup" aria-label={s.role}>
              {(["student", "parent"] as const).map((r) => <button type="button" key={r} role="radio" aria-checked={user!.role === r} className={user!.role === r ? "active" : ""}
                onClick={() => user!.role !== r && run(async () => setUser(await api<User>("/me", { method: "PATCH", body: { role: r } })), s.profileSaved)}>{t.admin.roles[r]}</button>)}
            </div>
          </>}
          <button className="btn primary">{c.save}</button>
        </motion.form>

        <motion.form className="glass panel" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 }}
          onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/me/password", { body: pw }); setPw({ current_password: "", new_password: "" }); }, s.passwordChanged); }}>
          <span className="panel-label mono">{s.security}</span><h3>{user!.has_password ? s.changePassword : s.setPassword}</h3>
          {user!.has_password && <Field label={s.currentPassword} type="password" required value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} autoComplete="current-password" />}
          <Field label={c.newPassword} type="password" required minLength={8} value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} autoComplete="new-password" />
          <button className="btn primary">{s.update}</button>
        </motion.form>

        <motion.form className="glass panel" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}
          onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/me/email", { body: em }); setSentTo(em.new_email); setEm({ new_email: "", password: "" }); }); }}>
          <span className="panel-label mono">{s.security}</span><h3>{user!.email ? s.changeEmail : s.addEmail}</h3>
          <p className="muted">{sentTo ? s.emailSent(sentTo) : s.emailHint}</p>
          <Field label={s.newEmail} type="email" required maxLength={320} value={em.new_email} onChange={(e) => setEm({ ...em, new_email: e.target.value })} autoComplete="email" />
          {user!.has_password && <Field label={s.currentPassword} type="password" required value={em.password} onChange={(e) => setEm({ ...em, password: e.target.value })} autoComplete="current-password" />}
          <button className="btn primary">{s.sendLink}</button>
        </motion.form>

        <motion.div className="glass panel" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.16 }}>
          <span className="panel-label mono">{s.privacyLabel}</span><h3>{s.myData}</h3>
          <p className="muted">{s.dataBefore}<Link to="/legal/privacy">{s.dataLink}</Link>.</p>
          <button className="btn glass-btn" onClick={exportData}><Download size={16} /> {s.download}</button>
        </motion.div>

        <NotificationPrefs />

        <motion.div className="glass panel danger" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.36 }}>
          <span className="panel-label mono">{s.dangerLabel}</span><h3>{s.deleteTitle}</h3>
          <p className="muted">{s.deleteText}</p>
          {!confirmDel ? <button className="btn danger-btn" onClick={() => setConfirmDel(true)}><Trash2 size={16} /> {s.deleteAccount}</button> : (
            <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/me", { method: "DELETE", body: { password: delPw } }); setToken(null); setUser(null); }); }}>
              {user!.has_password && <Field label={s.confirmPassword} type="password" required value={delPw} onChange={(e) => setDelPw(e.target.value)} />}
              <div className="row"><button className="btn danger-btn">{s.deleteForever}</button><button type="button" className="btn ghost" onClick={() => setConfirmDel(false)}>{c.cancel}</button></div>
            </form>
          )}
        </motion.div>
      </div>
    </>
  );
}
