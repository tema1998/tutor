import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { Field, Logo, Toggles } from "../components/bits";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-top"><Logo /><Toggles /></div>
      <main className="auth-card glass" id="main-content">
        <h1>{title}</h1>
        {children}
      </main>
    </div>
  );
}

export function ForgotPassword() {
  const toast = useToast();
  const { t } = useI18n();
  const a = t.auth;
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/auth/forgot-password", { body: { email } });
      setSent(true);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : t.common.requestFailed, "err");
    } finally { setBusy(false); }
  }

  return (
    <Shell title={a.resetTitle}>
      {sent ? (
        <p className="muted">{a.resetSentBefore}<b>{email}</b>{a.resetSentAfter}</p>
      ) : (
        <form onSubmit={submit}>
          <p className="muted">{a.resetIntro}</p>
          <Field label={t.common.email} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          <button className="btn primary block" disabled={busy}>{busy ? <Loader2 className="spin" size={18} /> : a.sendLink}</button>
        </form>
      )}
      <p className="muted center"><Link to="/login">{t.common.backToLogin}</Link></p>
    </Shell>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const { t } = useI18n();
  const a = t.auth, c = t.common;
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (p1 !== p2) return toast(c.passwordsMismatch, "err");
    setBusy(true);
    try {
      await api("/auth/reset-password", { body: { token: params.get("token") ?? "", new_password: p1 } });
      toast(a.passwordChanged);
      nav("/login", { replace: true });
    } catch (err) {
      toast(err instanceof ApiError ? err.message : a.resetFailed, "err");
    } finally { setBusy(false); }
  }

  return (
    <Shell title={a.newPasswordTitle}>
      <form onSubmit={submit}>
        <Field label={c.newPassword} type="password" required minLength={8} value={p1} onChange={(e) => setP1(e.target.value)} autoComplete="new-password" />
        <Field label={c.repeatPassword} type="password" required value={p2} onChange={(e) => setP2(e.target.value)} autoComplete="new-password" />
        <small className="muted">{c.passwordHint}</small>
        <button className="btn primary block" disabled={busy}>{busy ? <Loader2 className="spin" size={18} /> : a.savePassword}</button>
      </form>
    </Shell>
  );
}
