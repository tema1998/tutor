import { ArrowUpRight, CreditCard, LayoutDashboard, LogOut, Newspaper, Shield, Settings, ShieldCheck, Sparkles, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { nl, useI18n } from "../i18n";
import { InboxProvider, useInbox } from "../inbox";
import CommandCenter, { SearchTrigger } from "./CommandPalette";
import FeedbackWidget from "./FeedbackWidget";
import NotificationBell from "./NotificationBell";
import { Logo, Toggles } from "./bits";

export default function Shell({ children }: { children: ReactNode }) {
  return (
    <InboxProvider>
      <ShellInner>{children}</ShellInner>
    </InboxProvider>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const { changelog } = useInbox();
  const { t } = useI18n();
  const s = t.shell;
  const baseItems: { to: string; label: string; icon: LucideIcon; end: boolean; count?: number }[] = [
    { to: "/app", label: s.dashboard, icon: LayoutDashboard, end: true },
    { to: "/app/changelog", label: s.changelog, icon: Newspaper, end: false, count: changelog },
    { to: "/app/billing", label: s.billing, icon: CreditCard, end: false },
    { to: "/app/settings", label: s.settings, icon: Settings, end: false },
  ];
  const items = user!.is_admin ? [...baseItems, { to: "/app/admin", label: s.admin, icon: Shield, end: false }] : baseItems;
  const { pathname } = useLocation();
  const initials = (user!.full_name || user!.email).slice(0, 2).toUpperCase();
  const crumbs: Record<string, string> = {
    "/app/settings": s.settings, "/app/billing": s.billing, "/app/admin": s.adminCrumb, "/app/changelog": s.changelog,
  };
  return (
    <div className="shell">
      <aside className="sidebar glass">
        <Logo to="/app" />
        <div className="workspace-badge"><span><Sparkles size={16} /></span><div><b>{s.workspace}</b><small>NOVA / WORKSPACE</small></div></div>
        <SearchTrigger />
        <div><span className="nav-section-label mono">{s.navSection}</span><nav aria-label={s.navLabel}>
          {items.map(({ to, label, icon: I, end, count }, i) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => "nav-item" + (isActive ? " active" : "")}>
              <I size={17} /><span>{label}</span>{count ? <span className="nav-badge">{count}</span> : null}<span className="nav-index">0{i + 1}</span>
            </NavLink>
          ))}
        </nav></div>
        <div className="sidebar-note"><span className="eyebrow">{s.noteEyebrow}</span><p>{nl(s.note)}</p><Link className="text-link" to="/">{s.about} <ArrowUpRight size={13} /></Link></div>
        <div className="side-foot">
          <div className="me">
            {user!.avatar_url ? <img src={user!.avatar_url} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{initials}</span>}
            <div><b>{user!.full_name || s.yourAccount}</b><small>{user!.email}</small></div>
          </div>
          <div className="side-controls"><span>{s.orbit}</span><div className="row"><NotificationBell /><Toggles /><button className="icon-btn" onClick={signOut} aria-label={t.common.logout}><LogOut size={17} /></button></div></div>
        </div>
      </aside>

      <header className="topbar glass">
        <Logo to="/app" />
        <div className="row"><Toggles /><button className="icon-btn" onClick={signOut} aria-label={t.common.logout}><LogOut size={18} /></button></div>
      </header>

      <main className="content" id="main-content">
        <div className="content-top"><span>{s.workspace} <span>/</span> {crumbs[pathname] ?? s.overview}</span><span><ShieldCheck size={13} /> {s.dataControl}</span></div>
        {children}
      </main>
      <FeedbackWidget />
      <CommandCenter />

      <nav className="tabbar glass" aria-label={s.mobileNav}>
        {items.map(({ to, label, icon: I, end, count }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => "tab" + (isActive ? " active" : "")}>
            <I size={18} /><span>{label}</span>{count ? <span className="nav-badge">{count}</span> : null}
          </NavLink>
        ))}
        <NotificationBell tab />
      </nav>
    </div>
  );
}
