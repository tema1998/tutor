import { AnimatePresence, motion } from "framer-motion";
import {
  BarChart3, Bell, BookOpen, CornerDownLeft, CreditCard, HelpCircle, LayoutDashboard, LogOut, MessageSquarePlus, Moon, Newspaper, Search,
  Settings, Shield, Sun, User, Users, X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth";
import { useSubjects } from "../learn";
import { useI18n } from "../i18n";
import { marked, useInbox } from "../inbox";
import { flipTheme } from "./bits";

export const MOD = typeof navigator !== "undefined" && /mac/i.test(navigator.platform || "") ? "⌘" : "Ctrl";

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);

export function SearchTrigger({ className = "" }: { className?: string }) {
  const { t } = useI18n();
  const { setPaletteOpen } = useInbox();
  return (
    <button className={`palette-trigger ${className}`} onClick={() => setPaletteOpen(true)} aria-label={t.palette.label}>
      <Search size={15} /><span>{t.palette.trigger}</span>
      <kbd>{MOD} K</kbd>
    </button>
  );
}

/** Command palette (⌘K / Ctrl+K), hotkey listener and the "?" shortcuts cheat sheet. Mounted once inside the shell. */
export default function CommandCenter() {
  const { t } = useI18n();
  const p = t.palette;
  const { user, signOut } = useAuth();
  const { unread, changelog, paletteOpen, setPaletteOpen, helpOpen, setHelpOpen } = useInbox();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const chord = useRef(0);
  const subjects = useSubjects();

  const close = () => setPaletteOpen(false);
  const go = (to: string) => { close(); nav(to); };

  type Action = { id: string; label: string; hint: string; icon: typeof Bell; count?: number; run: () => void };
  const actions = useMemo<Action[]>(() => {
    const a: Action[] = [
      { id: "dashboard", label: p.goDashboard, hint: "G D", icon: LayoutDashboard, run: () => go("/app") },
      ...(user?.role === "student" ? [
        { id: "stats", label: p.goStats, hint: "", icon: BarChart3, run: () => go("/app/stats") },
        ...(subjects ?? []).map((s) => ({ id: `subject-${s.id}`, label: p.goSubject(s.name), hint: "", icon: BookOpen, run: () => go(`/app/subjects/${s.id}`) })),
      ] : []),
      { id: "family", label: p.goFamily, hint: "", icon: Users, run: () => go("/app/family") },
      { id: "notifications", label: p.openNotifications, hint: "N", icon: Bell, count: unread, run: () => { close(); window.dispatchEvent(new Event("nova:open-bell")); } },
      { id: "changelog", label: p.goChangelog, hint: "C", icon: Newspaper, count: changelog, run: () => go("/app/changelog") },
      { id: "billing", label: p.goBilling, hint: "G B", icon: CreditCard, run: () => go("/app/billing") },
      { id: "settings", label: p.goSettings, hint: ",", icon: Settings, run: () => go("/app/settings") },
    ];
    if (user?.is_admin) a.push({ id: "admin", label: p.goAdmin, hint: "G A", icon: Shield, run: () => go("/app/admin") });
    a.push(
      { id: "prefs", label: p.notificationPrefs, hint: "", icon: User, run: () => { go("/app/settings"); setTimeout(() => document.getElementById("notification-prefs")?.scrollIntoView({ block: "center" }), 60); } },
      { id: "feedback", label: p.feedback, hint: "", icon: MessageSquarePlus, run: () => { close(); window.dispatchEvent(new Event("nova:feedback")); } },
      { id: "theme", label: p.theme, hint: "", icon: document.documentElement.dataset.theme === "dark" ? Sun : Moon, run: () => { flipTheme(); close(); } },
      { id: "help", label: p.help, hint: "?", icon: HelpCircle, run: () => { setPaletteOpen(false); setHelpOpen(true); } },
      { id: "logout", label: t.common.logout, hint: "", icon: LogOut, run: () => { close(); signOut(); } },
    );
    return a;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, unread, changelog, user?.is_admin, user?.role, subjects, t.common.logout]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? actions.filter((a) => (a.label + " " + a.id + " " + a.hint).toLowerCase().includes(needle)) : actions;
  }, [actions, q]);

  useEffect(() => {
    if (paletteOpen) { marked("palette"); setQ(""); setActive(0); setTimeout(() => inputRef.current?.focus(), 30); }
  }, [paletteOpen]);
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // global hotkeys: ⌘K / Ctrl+K, ?, single-letter jumps and the g* two-key chords
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen((v) => !v); return; }
      if (typing(e.target)) return;
      if (e.key === "Escape") { setPaletteOpen(false); setHelpOpen(false); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = Date.now(), prev = chord.current > now - 700;
      chord.current = e.key === "g" ? now : 0;
      const k = e.key === "?" ? "?" : e.key.toLowerCase();
      if (k === "?") { setHelpOpen(true); return; }
      if (k === "n") { window.dispatchEvent(new Event("nova:open-bell")); return; }
      if (k === "c") { nav("/app/changelog"); return; }
      if (k === ",") { nav("/app/settings"); return; }
      if (prev && ["d", "b", "s", "a"].includes(k)) nav({ d: "/app", b: "/app/billing", s: "/app/settings", a: "/app/admin" }[k]!);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nav, setPaletteOpen, setHelpOpen]);

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, filtered.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && filtered[active]) { e.preventDefault(); filtered[active].run(); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  };

  return (
    <>
      <AnimatePresence>
        {paletteOpen && (
          <motion.div className="overlay" onClick={close} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="palette glass" role="dialog" aria-modal="true" aria-label={p.label}
              initial={{ opacity: 0, y: -14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }} transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}>
              <div className="palette-search">
                <Search size={17} />
                <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onInputKey}
                  placeholder={p.placeholder} aria-label={p.placeholder} role="combobox" aria-expanded="true" />
                <button className="icon-btn sm-btn" onClick={close} aria-label={t.common.cancel}><X size={15} /></button>
              </div>
              <div className="palette-list" role="listbox" ref={listRef}>
                {filtered.map((a, i) => (
                  <button key={a.id} data-i={i} role="option" aria-selected={i === active}
                    className={"palette-item" + (i === active ? " active" : "")}
                    onMouseEnter={() => setActive(i)} onClick={() => a.run()}>
                    <a.icon size={16} /><span>{a.label}</span>
                    {a.count ? <span className="count">{a.count}</span> : null}
                    {a.hint && <kbd>{a.hint}</kbd>}
                  </button>
                ))}
                {!filtered.length && <p className="palette-empty muted">{p.empty}</p>}
              </div>
              <div className="palette-foot">
                <span><kbd>↑↓</kbd> {p.nav}</span>
                <span><kbd><CornerDownLeft size={10} /></kbd> {p.select}</span>
                <span><kbd>Esc</kbd> {p.close}</span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {helpOpen && (
          <motion.div className="overlay" onClick={() => setHelpOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="palette glass shortcuts-card" role="dialog" aria-modal="true" aria-label={p.shortcuts.title}
              initial={{ opacity: 0, y: -14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }} transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}>
              <div className="panel-top"><h2>{p.shortcuts.title}</h2><button className="icon-btn" onClick={() => setHelpOpen(false)} aria-label={t.common.cancel}><X size={16} /></button></div>
              <div className="shortcuts-grid">
                {[
                  [`${MOD} K`, p.trigger],
                  ["N", p.shortcuts.notifications],
                  ["C", p.shortcuts.changelog],
                  [",", p.shortcuts.settings],
                  ["G D", p.shortcuts.goDashboard],
                  ["G B", p.shortcuts.goBilling],
                  [user?.is_admin ? "G A" : "", p.shortcuts.goAdmin],
                  ["?", p.shortcuts.help],
                  ["Esc", p.shortcuts.close],
                ].filter(([k]) => k).map(([keys, label]) => (
                  <div className="shortcut-row" key={keys}>
                    <span className="keys">{keys.split(" ").map((x, i) => <kbd key={i}>{x}</kbd>)}</span>
                    <span className="muted">{label}</span>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
