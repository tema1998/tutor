import { BarChart3, CreditCard, GraduationCap, LayoutDashboard, LogOut, Newspaper, RotateCcw, Settings, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useAuth } from "../auth";
import { useI18n } from "../i18n";
import { randomQuote, useQuotes } from "../quotes";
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
  type Item = { to: string; label: string; icon: LucideIcon; end: boolean; count?: number; tab?: boolean };
  const parent = user!.role === "parent";
  const baseItems: Item[] = parent ? [
    { to: "/app/family", label: s.children, icon: Users, end: false, tab: true },
    { to: "/app/billing", label: s.billing, icon: CreditCard, end: false, tab: true },
  ] : [
    { to: "/app", label: s.dashboard, icon: LayoutDashboard, end: true, tab: true },
    { to: "/app/mistakes", label: s.mistakes, icon: RotateCcw, end: false, tab: true },
    { to: "/app/stats", label: s.stats, icon: BarChart3, end: false, tab: true },
    { to: "/app/family", label: s.family, icon: Users, end: false },
    { to: "/app/billing", label: s.billing, icon: CreditCard, end: false, tab: true },
  ];
  const items: Item[] = [
    ...baseItems,
    { to: "/app/changelog", label: s.changelog, icon: Newspaper, end: false, count: changelog },
    { to: "/app/settings", label: s.settings, icon: Settings, end: false, tab: true },
  ];
  const { pathname } = useLocation();
  const display = user!.full_name || user!.username || user!.email || "";
  const initials = display.slice(0, 2).toUpperCase();
  const crumbs: Record<string, string> = {
    "/app/settings": s.settings, "/app/billing": s.billing, "/app/changelog": s.changelog,
    "/app/stats": s.stats, "/app/family": parent ? s.children : s.family, "/app/mistakes": t.titles.mistakes,
  };
  const pool = useQuotes();
  const [quote] = useState(() => randomQuote(-1, pool));
  return (
    <div className="shell">
      <aside className="sidebar glass">
        <Logo />
        <div className="workspace-badge"><span><GraduationCap size={16} /></span><div><b>{s.workspace}</b><small>{parent ? s.parentBadge : s.studentBadge}</small></div></div>
        <SearchTrigger />
        <div><span className="nav-section-label mono">{s.navSection}</span><nav aria-label={s.navLabel}>
          {items.map(({ to, label, icon: I, end, count }, i) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => "nav-item" + (isActive ? " active" : "")}>
              <I size={17} /><span>{label}</span>{count ? <span className="nav-badge">{count}</span> : null}<span className="nav-index">0{i + 1}</span>
            </NavLink>
          ))}
        </nav></div>
        <figure className="sidebar-note"><span className="eyebrow">{s.noteEyebrow}</span><p>{quote.text}</p><figcaption className="muted">— {quote.author}</figcaption></figure>
        <div className="side-foot">
          <div className="me">
            {user!.avatar_url ? <img src={user!.avatar_url} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{initials}</span>}
            <div><b>{user!.full_name || s.yourAccount}</b><small>{user!.email ?? user!.username}</small></div>
          </div>
          <div className="side-controls"><span>{s.orbit}</span><div className="row"><NotificationBell /><Toggles /><button className="icon-btn" onClick={signOut} aria-label={t.common.logout}><LogOut size={17} /></button></div></div>
        </div>
      </aside>

      <header className="topbar glass">
        <Logo />
        <div className="row"><Toggles /><button className="icon-btn" onClick={signOut} aria-label={t.common.logout}><LogOut size={18} /></button></div>
      </header>

      <main className="content" id="main-content">
        <div className="content-top"><span>{s.workspace} <span>/</span> {crumbs[pathname] ?? s.overview}</span><span><ShieldCheck size={13} /> {s.dataControl}</span></div>
        {children}
      </main>
      <FeedbackWidget />
      <CommandCenter />

      <nav className="tabbar glass" aria-label={s.mobileNav}>
        {items.filter((i) => i.tab).map(({ to, label, icon: I, end, count }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => "tab" + (isActive ? " active" : "")}>
            <I size={18} /><span>{label}</span>{count ? <span className="nav-badge">{count}</span> : null}
          </NavLink>
        ))}
        <NotificationBell tab />
      </nav>
    </div>
  );
}
