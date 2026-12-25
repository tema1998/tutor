import { motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Eye, EyeOff, GraduationCap, HeartHandshake, Loader2 } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError, setToken, type TokenOut } from "../api";
import { useAuth } from "../auth";
import { Field, GoogleButton, Logo, Orbit, Toggles } from "../components/bits";
import { QuoteCard } from "../components/Quote";
import { nl, useI18n } from "../i18n";
import { useToast } from "../toast";

export default function AuthPage({ mode }: { mode: "login" | "register" }) {
  const reg = mode === "register";
  const { signIn, setUser } = useAuth();
  const { t } = useI18n();
  const a = t.auth, c = t.common;
  const toast = useToast();
  const [params] = useSearchParams();
  const [role, setRole] = useState<"student" | "parent">(params.get("role") === "parent" ? "parent" : "student");
  const [f, setF] = useState({ email: "", password: "", password2: "" });
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reg && !terms) return toast(a.consentToast, "err");
    if (reg && f.password !== f.password2) return toast(c.passwordsMismatch, "err");
    setBusy(true);
    try {
      if (reg) {
        const r = await api<TokenOut | { detail: string }>("/auth/register", { body: { email: f.email, password: f.password, accept_terms: terms, role } });
        // with EMAIL_VERIFICATION=false the backend signs the user in right away
        if ("access_token" in r) { setToken(r.access_token); setUser(r.user); } else setSent(true);
      } else {
        await signIn("/auth/login", { email: f.email, password: f.password });
      }
    } catch (err) {
      setUnverified(err instanceof ApiError && err.status === 403);
      toast(err instanceof ApiError ? err.message : c.requestFailed, "err");
    } finally { setBusy(false); }
  }

  async function resend() {
    try {
      await api("/auth/resend-verification", { body: { email: f.email } });
      toast(a.resent);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : a.resendFailed, "err");
    }
  }

  if (sent) return (
    <div className="auth-page">
      <div className="auth-top"><Logo /><Toggles /></div>
      <main className="auth-card glass" id="main-content">
        <span className="eyebrow">{a.sentEyebrow}</span>
        <h1>{a.sentTitle}</h1>
        <p className="muted">{a.sentBefore}<b>{f.email}</b>{a.sentAfter}</p>
        <button type="button" className="btn block" onClick={resend}>{a.resend}</button>
        <p className="muted center"><Link to="/login">{c.backToLogin}</Link></p>
      </main>
    </div>
  );

  return (
    <div className="auth-page">
      <div className="auth-top"><Logo /><div className="row"><Link className="back" to="/"><ArrowLeft size={14} /> {c.toHome}</Link><Toggles /></div></div>
      <main className="auth-layout" id="main-content">
      <aside className="auth-editorial"><span className="eyebrow">{a.editorialEyebrow}</span><h2>{nl(a.editorialTitle)}<br /><span>{a.editorialAccent}</span></h2><Orbit /><div className="auth-editorial-foot"><QuoteCard compact /><span>{nl(a.editorialFoot)}</span></div></aside>
      <motion.form className="auth-card" onSubmit={submit} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .4 }}>
        <div className="auth-step eyebrow"><span>{reg ? "01 /" : "↗ /"}</span>{reg ? a.regStep : a.loginStep}</div>
        <h1>{reg ? a.regTitle : a.loginTitle}</h1>
        <p className="muted">{reg ? a.regLead : a.loginLead}</p>

        {reg && (
          <div className="role-pick" role="radiogroup" aria-label={a.roleLabel}>
            {([["student", a.roleStudent, a.roleStudentHint, GraduationCap], ["parent", a.roleParent, a.roleParentHint, HeartHandshake]] as const).map(([k, label, hint, Icon]) => (
              <button type="button" key={k} role="radio" aria-checked={role === k} className={role === k ? "active" : ""} onClick={() => setRole(k)}>
                <Icon size={20} /><b>{label}</b><small>{hint}</small>
              </button>
            ))}
          </div>
        )}

        <GoogleButton acceptTerms={terms} role={role} />

        {reg ? <Field label={c.email} type="email" required value={f.email} onChange={set("email")} autoComplete="email" />
          : <Field label={c.emailOrLogin} required value={f.email} onChange={set("email")} autoComplete="username" autoCapitalize="none" />}
        <div className="password-field"><Field label={c.password} type={showPassword ? "text" : "password"} required minLength={reg ? 8 : undefined} value={f.password} onChange={set("password")} autoComplete={reg ? "new-password" : "current-password"} /><button type="button" className="icon-btn password-toggle" aria-label={showPassword ? a.hidePassword : a.showPassword} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
        {reg && <Field label={c.repeatPassword} type="password" required value={f.password2} onChange={set("password2")} autoComplete="new-password" />}
        {reg && <small className="muted">{c.passwordHint}</small>}

        {reg && (
          <label className="check">
            <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
            <span>
              {a.consent1}<Link to="/legal/terms" target="_blank">{a.consentTerms}</Link>{a.consent2}<Link to="/legal/privacy" target="_blank">{a.consentPolicy}</Link>
            </span>
          </label>
        )}

        <button className="btn primary block" disabled={busy}>
          {busy ? <Loader2 className="spin" size={18} /> : <>{reg ? a.register : a.login} <ArrowRight size={18} /></>}
        </button>
        {!reg && <p className="muted center"><Link to="/forgot-password">{a.forgot}</Link></p>}
        {!reg && <p className="muted center">{a.childHint}</p>}
        {unverified && <button type="button" className="btn block" onClick={resend}>{a.resend}</button>}
        <p className="muted center">
          {reg ? <>{a.haveAccount} <Link to="/login">{a.login}</Link></> : <>{a.noAccount} <Link to="/register">{a.create}</Link></>}
        </p>
      </motion.form>
      </main>
      <footer className="auth-footer"><span>© {new Date().getFullYear()} Skillio</span><Link to="/legal/privacy">{c.privacy}</Link><Link to="/legal/terms">{c.terms}</Link></footer>
    </div>
  );
}
