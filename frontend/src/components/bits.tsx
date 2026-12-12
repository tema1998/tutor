import { Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { useToast } from "../toast";
import { ApiError } from "../api";
import { useI18n } from "../i18n";

export const Logo = ({ to = "/" }: { to?: string }) => (
  <Link to={to} className="logo" aria-label={useI18n().t.ui.logoLabel}>
    <span className="logo-mark"><svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><path d="M23 9.5C21.5 7.5 19 6.5 16 6.5c-4 0-6.5 2-6.5 4.8 0 6.4 13.5 3.6 13.5 10 0 2.9-2.8 4.9-7 4.9-3.2 0-5.8-1.1-7.5-3.2M25 5l2-2" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="square" /></svg></span>
    <span>skillio<span className="logo-period">.</span></span>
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
      <div className="orbit-core"><svg viewBox="0 0 100 100" fill="none"><path d="M70 32c-4.5-6-11.5-9-20-9-11.5 0-19 5.8-19 14 0 18.5 39 10.5 39 29 0 8.5-8 14-20 14-9.5 0-17-3.3-22-9.3" stroke="currentColor" strokeWidth="8" /></svg></div>
      <span className="orbit-satellite" />
    </div>
  );
}

/** Header switches (theme). */
export const Toggles = () => <div className="row toggles"><ThemeToggle /></div>;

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

export function GoogleButton({ acceptTerms, role = "student" }: { acceptTerms: boolean; role?: "student" | "parent" }) {
  const ref = useRef<HTMLDivElement>(null);
  const accept = useRef(acceptTerms);
  accept.current = acceptTerms;
  const roleRef = useRef(role);
  roleRef.current = role;
  const { signIn } = useAuth();
  const toast = useToast();
  const { t } = useI18n();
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
          try { await signIn("/auth/google", { credential: res.credential, accept_terms: accept.current, role: roleRef.current }); }
          catch (e) {
            const m = e instanceof ApiError ? e.message : msg.current.googleError;
            toast(m === "consent_required" ? msg.current.consentRequired : m, "err");
          }
        },
      });
      window.google.accounts.id.renderButton(ref.current, {
        theme: "filled_black", size: "large", shape: "pill", width: 320, text: "continue_with", locale: "ru",
      });
    };
    if (window.google?.accounts) return init();
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = init;
    document.head.appendChild(s);
  }, [clientId, signIn, toast]);

  if (!clientId) return null;
  return <><div className="google-wrap" ref={ref} /><div className="divider"><span>{t.ui.orEmail}</span></div></>;
}
