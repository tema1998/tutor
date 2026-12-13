import { motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Loader2, ShieldCheck } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, setAdminToken } from "../api";
import { Field, Logo, Toggles } from "../components/bits";
import { useI18n } from "../i18n";

const Admin = lazy(() => import("./Admin"));

export default function AdminPortal() {
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    let active = true;
    const expired = () => { setAuthenticated(false); setPassword(""); setError(t.admin.sessionExpired); };
    window.addEventListener("admin-session-expired", expired);
    api<{ access_token: string }>("/admin-auth/session", { method: "POST" })
      .then((s) => { if (active) { setAdminToken(s.access_token); setAuthenticated(true); } })
      .catch(() => {})
      .finally(() => { if (active) setReady(true); });
    return () => { active = false; setAdminToken(null); window.removeEventListener("admin-session-expired", expired); };
  }, [t]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const s = await api<{ access_token: string }>("/admin-auth/login", { body: { login, password } });
      setAdminToken(s.access_token); setAuthenticated(true); setPassword("");
    } catch (e) { setError(e instanceof Error ? e.message : t.common.error); }
    finally { setBusy(false); }
  };
  const logout = async () => {
    await api("/admin-auth/logout", { method: "POST" }).catch(() => {});
    setAdminToken(null); setAuthenticated(false);
  };

  if (!ready) return <div className="splash"><div className="spinner" /></div>;
  if (!authenticated) return (
    <div className="auth-page">
      <div className="auth-top"><Logo /><div className="row"><Link className="back" to="/"><ArrowLeft size={14} /> {t.common.toHome}</Link><Toggles /></div></div>
      <motion.form className="auth-card glass" id="main-content" onSubmit={submit} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .4 }}>
        <div className="auth-step eyebrow"><span><ShieldCheck size={12} /></span>{t.admin.eyebrow}</div>
        <h1>{t.admin.loginTitle}</h1>
        <p className="muted">{t.admin.loginLead}</p>
        <Field label={t.admin.loginLabel} autoComplete="username" autoCapitalize="none" value={login} onChange={(e) => setLogin(e.target.value)} required maxLength={254} />
        <div className="password-field">
          <Field label={t.common.password} type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required maxLength={1024} />
          <button type="button" className="icon-btn password-toggle" aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
        </div>
        {error && <p role="alert" className="form-error">{error}</p>}
        <button className="btn primary block" disabled={busy}>
          {busy ? <Loader2 className="spin" size={18} /> : <>{t.admin.loginButton} <ArrowRight size={18} /></>}
        </button>
      </motion.form>
      <footer className="auth-footer"><span>© {new Date().getFullYear()} Skillio</span></footer>
    </div>
  );
  return <main id="main-content" className="content">
    <button className="btn ghost" onClick={logout}>{t.common.logout}</button>
    <Suspense fallback={<div className="spinner" />}><Admin /></Suspense>
  </main>;
}
