import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { api, setAdminToken } from "../api";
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
  return <main id="main-content" className="content">
    {authenticated ? <>
      <button className="btn ghost" onClick={logout}>{t.common.logout}</button>
      <Suspense fallback={<div className="spinner" />}><Admin /></Suspense>
    </> : <form className="auth-card glass" onSubmit={submit}>
      <h1>{t.admin.loginTitle}</h1>
      <label>{t.admin.loginLabel}<input autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} required maxLength={254} /></label>
      <label>{t.common.password}<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required maxLength={1024} /></label>
      {error && <p role="alert">{error}</p>}
      <button className="btn" disabled={busy}>{t.admin.loginButton}</button>
    </form>}
  </main>;
}
