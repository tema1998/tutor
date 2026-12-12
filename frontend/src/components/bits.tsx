import { Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { useToast } from "../toast";
import { ApiError } from "../api";
import { useI18n } from "../i18n";

export const Logo = ({ to = "/" }: { to?: string }) => (
  <Link to={to} className="logo" aria-label={useI18n().t.ui.logoLabel}>
    <span className="logo-mark"><svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M8 24V8l16 16V8M17 8h7v7" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="square" strokeLinejoin="miter" /></svg></span>
    <span>nova<span className="logo-period">.</span></span>
  </Link>
);

export function Orbit() {
  return (
    <div className="orbit" aria-hidden="true">
      <svg className="orbit-paths" viewBox="0 0 600 600" fill="none">
        <circle cx="300" cy="300" r="249" className="orbit-boundary" />
        <path d="M300 22v556M22 300h556" className="orbit-guides" />
        <g className="orbit-rings">
          {[0, 30, 60, 90, 120, 150].map(angle => <ellipse key={angle} cx="300" cy="300" rx="233" ry="89" transform={`rotate(${angle} 300 300)`} />)}
        </g>
        <circle cx="300" cy="51" r="5" fill="currentColor" stroke="none" />
        <circle cx="549" cy="300" r="4" fill="currentColor" stroke="none" />
      </svg>
      <div className="orbit-core"><svg viewBox="0 0 100 100" fill="none"><path d="M28 72V28l44 44V28M50 28h22v22" stroke="currentColor" strokeWidth="7" /></svg></div>
      <span className="orbit-satellite" />
    </div>
  );
}

export function LangToggle() {
  const { lang, t, setLang } = useI18n();
  const next = lang === "ru" ? "en" : "ru";
  return (
    <button className="icon-btn lang-btn" onClick={() => setLang(next)} aria-label={t.ui.switchLang} title={t.ui.switchLang} lang={next}>
      {next.toUpperCase()}
    </button>
  );
}

/** Language + theme switches, shown together in every header. */
export const Toggles = () => <div className="row toggles"><LangToggle /><ThemeToggle /></div>;

export function flipTheme() {
  const n = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = n;
  localStorage.setItem("theme", n);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", n === "dark" ? "#191b18" : "#f4f2ec");
  window.dispatchEvent(new Event("nova:theme"));
}

export function ThemeToggle() {
  const { t: i18n } = useI18n();
  const [t, setT] = useState(document.documentElement.dataset.theme);
  useEffect(() => {
    const sync = () => setT(document.documentElement.dataset.theme);
    window.addEventListener("nova:theme", sync);
    return () => window.removeEventListener("nova:theme", sync);
  }, []);
  return (
    <button className="icon-btn" onClick={flipTheme} aria-label={t === "dark" ? i18n.ui.themeToLight : i18n.ui.themeToDark} title={t === "dark" ? i18n.ui.themeLight : i18n.ui.themeDark}>
      {t === "dark" ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

export function CookieBanner() {
  const { t } = useI18n();
  const [show, setShow] = useState(!localStorage.getItem("cookie_ack"));
  if (!show) return null;
  return (
    <div className="cookie glass">
      <p>
        {t.ui.cookieText}{" "}
        <Link to="/legal/cookies">{t.ui.cookieLink}</Link>.
      </p>
      <button className="btn sm" onClick={() => { localStorage.setItem("cookie_ack", "1"); setShow(false); }}>{t.ui.cookieOk}</button>
    </div>
  );
}

export function Field(props: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const { label, ...rest } = props;
  return (
    <label className="field">
      <input placeholder=" " {...rest} />
      <span>{label}</span>
    </label>
  );
}

declare global { interface Window { google?: any } }

export function GoogleButton({ acceptTerms }: { acceptTerms: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const accept = useRef(acceptTerms);
  accept.current = acceptTerms;
  const { signIn } = useAuth();
  const toast = useToast();
  const { lang, t } = useI18n();
  const msg = useRef(t.ui);
  msg.current = t.ui;
  const [clientId, setClientId] = useState("");

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((c) => setClientId(c.google_client_id || "")).catch(() => {});
  }, []);

  useEffect(() => {
    if (!clientId) return;
    const init = () => {
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: async (res: { credential: string }) => {
          try { await signIn("/auth/google", { credential: res.credential, accept_terms: accept.current }); }
          catch (e) {
            const m = e instanceof ApiError ? e.message : msg.current.googleError;
            toast(m === "consent_required" ? msg.current.consentRequired : m, "err");
          }
        },
      });
      window.google.accounts.id.renderButton(ref.current, {
        theme: "filled_black", size: "large", shape: "pill", width: 320, text: "continue_with", locale: lang,
      });
    };
    if (window.google?.accounts) return init();
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = init;
    document.head.appendChild(s);
  }, [clientId, signIn, toast, lang]);

  if (!clientId) return null;
  return <><div className="google-wrap" ref={ref} /><div className="divider"><span>{t.ui.orEmail}</span></div></>;
}
