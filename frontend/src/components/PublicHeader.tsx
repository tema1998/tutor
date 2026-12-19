import { ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { Logo, Toggles } from "./bits";
import type { Plan } from "./Plans";

export default function PublicHeader({ pricingAvailable }: { pricingAvailable?: boolean }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [hasPlans, setHasPlans] = useState(false);
  useEffect(() => {
    if (pricingAvailable !== undefined) return;
    let active = true;
    api<Plan[]>("/billing/plans").then(plans => { if (active) setHasPlans(plans.length > 0); }).catch(() => {});
    return () => { active = false; };
  }, [pricingAvailable]);
  const l = t.landing;
  const anchor = pathname === "/" ? "" : "/";
  return <header className="nav public-header">
    <Logo />
    <nav className="nav-links" aria-label={l.navLabel}>
      <a href={`${anchor}#inside`}>{l.inside}</a>
      <a href={`${anchor}#approach`}>{l.approach}</a>
      <a href={`${anchor}#questions`}>{l.questions}</a>
      {(pricingAvailable ?? hasPlans) && <a href={`${anchor}#pricing`}>{l.pricing}</a>}
      <Link to="/download" aria-current={pathname.replace(/\/$/, "") === "/download" ? "page" : undefined}>{t.android.nav}</Link>
    </nav>
    <div className="row nav-actions">
      <Toggles />
      {!user && <Link className="nav-login hide-xs" to="/login">{l.login}</Link>}
      <Link className="btn primary sm" to={user ? "/app" : "/register"}>{user ? l.toApp : l.start}<ArrowUpRight size={16} /></Link>
    </div>
  </header>;
}
