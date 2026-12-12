import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { Logo, Toggles } from "../components/bits";
import { useI18n } from "../i18n";
import { useToast } from "../toast";
import type { Child } from "./Family";

export const PENDING_INVITE = "family_invite";

/** Opened from a student's invite link. Guests sign in / register as a parent first; the token waits in sessionStorage. */
export default function FamilyLink() {
  const [params] = useSearchParams();
  const { user, loading } = useAuth();
  const { t } = useI18n();
  const f = t.family;
  const toast = useToast();
  const [done, setDone] = useState(false);
  const started = useRef(false);
  const token = params.get("token") || sessionStorage.getItem(PENDING_INVITE) || "";

  useEffect(() => {
    if (loading || !token) return;
    if (!user) { sessionStorage.setItem(PENDING_INVITE, token); return; }
    if (user.role !== "parent" || started.current) return;
    started.current = true;
    sessionStorage.removeItem(PENDING_INVITE);
    api<Child>("/family/link", { body: { token } })
      .then((c) => toast(f.linked(c.full_name || c.username || c.email || "")))
      .catch((e) => toast(e instanceof ApiError ? e.message : t.common.error, "err"))
      .finally(() => setDone(true));
  }, [user, loading, token, toast, f, t.common.error]);

  if (!token) return <Navigate to="/" replace />;
  if (done) return <Navigate to="/app/family" replace />;
  if (!loading && !user) return <Navigate to="/register?role=parent" replace />;
  return (
    <div className="auth-page">
      <div className="auth-top"><Logo /><Toggles /></div>
      <main className="auth-card glass" id="main-content">
        <h1>{f.linkingTitle}</h1>
        {user && user.role !== "parent" ? <p className="muted">{f.needParent} <Link to="/app">{t.common.toHome}</Link></p> : <div className="spinner" />}
      </main>
    </div>
  );
}
