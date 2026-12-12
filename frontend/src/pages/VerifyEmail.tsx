import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import { Logo, Toggles } from "../components/bits";
import { useI18n } from "../i18n";
import { useToast } from "../toast";

export default function VerifyEmail({ change = false }: { change?: boolean }) {
  const [params] = useSearchParams();
  const { signIn } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const nav = useNavigate();
  const [error, setError] = useState("");
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    signIn(change ? "/auth/confirm-email-change" : "/auth/verify-email", { token: params.get("token") ?? "" })
      .then(() => { if (change) toast(t.auth.emailChanged); nav(change ? "/app/settings" : "/app", { replace: true }); })
      .catch((e) => setError(e instanceof ApiError ? e.message : change ? t.auth.emailChangeFailed : t.auth.verifyFailed));
  }, []);

  return (
    <div className="auth-page">
      <div className="auth-top"><Logo /><Toggles /></div>
      <main className="auth-card glass" id="main-content" aria-live="polite">
        {error ? (
          <>
            <h1>{t.common.error}</h1>
            <p className="muted">{error}</p>
            <p className="muted center"><Link to="/login">{t.auth.goLogin}</Link></p>
          </>
        ) : (
          <>
            <h1>{change ? t.auth.emailChanging : t.auth.verifying}</h1>
            <div className="spinner" />
          </>
        )}
      </main>
    </div>
  );
}
