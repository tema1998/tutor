import { AnimatePresence, motion } from "framer-motion";
import { Bell, CheckCheck, ShieldAlert, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../api";
import { nl, useI18n } from "../i18n";
import { marked, useInbox, type NotifList, type Notification } from "../inbox";
import { useToast } from "../toast";

const PAGE = 15;

const kindIcon = (kind: string) =>
  kind === "security" ? <ShieldAlert size={15} /> : kind === "product" ? <Sparkles size={15} /> : <Bell size={15} />;

/** `tab` — the instance living in the mobile tab bar; it answers the open event only on small screens. */
export default function NotificationBell({ tab = false }: { tab?: boolean }) {
  const { t, locale } = useI18n();
  const n = t.notifications;
  const c = t.common;
  const toast = useToast();
  const { unread, refresh, decUnread, zeroUnread } = useInbox();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : c.error, "err");

  const load = async (before?: string) => {
    setLoading(true);
    try {
      const r = await api<NotifList>("/me/notifications" + (before ? `?limit=${PAGE}&before=${encodeURIComponent(before)}` : `?limit=${PAGE}`));
      setItems((i) => before ? [...i, ...r.items] : r.items);
      setHasMore(r.has_more);
    } catch (e) { fail(e); }
    setLoading(false);
  };

  useEffect(() => {
    const openBell = () => { if (window.matchMedia("(max-width: 860px)").matches === tab) setOpen(true); };
    window.addEventListener("nova:open-bell", openBell);
    const onDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", onDown);
    return () => { window.removeEventListener("nova:open-bell", openBell); window.removeEventListener("pointerdown", onDown); };
  }, [tab]);

  useEffect(() => {
    if (open) { marked("notifications"); load(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const markRead = async (item: Notification) => {
    if (item.read_at) return;
    setItems((i) => i.map((x) => (x.id === item.id ? { ...x, read_at: new Date().toISOString() } : x)));
    decUnread();
    try { await api(`/me/notifications/${item.id}/read`, { method: "POST", body: {} }); } catch { refresh(); }
  };

  const readAll = async () => {
    zeroUnread();
    setItems((i) => i.map((x) => ({ ...x, read_at: x.read_at ?? new Date().toISOString() })));
    try { await api("/me/notifications/read-all", { method: "POST", body: {} }); } catch (e) { fail(e); refresh(); }
  };

  const remove = async (item: Notification) => {
    setItems((i) => i.filter((x) => x.id !== item.id));
    if (!item.read_at) decUnread();
    try { await api(`/me/notifications/${item.id}`, { method: "DELETE" }); } catch (e) { fail(e); load(); }
  };

  const fmt = (d: string) => new Date(d).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <div className={tab ? "bell bell-tab" : "bell"} ref={rootRef}>
      <button className={tab ? "tab" : "icon-btn"} onClick={() => setOpen(!open)} aria-label={n.bell} aria-expanded={open} title={n.bell}>
        <span className="bell-icon"><Bell size={tab ? 18 : 17} />{unread > 0 && <span className="bell-badge" aria-hidden>{unread > 9 ? "9+" : unread}</span>}</span>
        {tab && <span>{n.bell}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="glass bell-panel" role="dialog" aria-label={n.title}
            initial={{ opacity: 0, y: 8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.15 }}>
            <div className="panel-top">
              <h2>{n.title}</h2>
              <button className="icon-btn" onClick={() => setOpen(false)} aria-label={n.close}><X size={15} /></button>
            </div>
            {items.length > 0 && (
              <button className="text-link bell-read-all" onClick={readAll}><CheckCheck size={14} /> {n.readAll}</button>
            )}
            <div className="bell-list">
              {items.map((item) => (
                <div key={item.id} className={"bell-item" + (item.read_at ? "" : " unread")}>
                  <span className={`bell-kind ${item.kind}`}>{kindIcon(item.kind)}</span>
                  <div className="bell-body">
                    <b>{item.title}</b>
                    {item.body && <p>{item.body}</p>}
                    <small className="muted">{n.kinds[item.kind as keyof typeof n.kinds] ?? item.kind} · {fmt(item.created_at)}</small>
                    {item.link && <Link className="text-link" to={item.link} onClick={() => { markRead(item); setOpen(false); }}>{n.open}</Link>}
                  </div>
                  <span className="bell-actions">
                    {!item.read_at && <button className="icon-btn sm-btn" onClick={() => markRead(item)} aria-label={n.markRead} title={n.markRead}><CheckCheck size={14} /></button>}
                    <button className="icon-btn sm-btn" onClick={() => remove(item)} aria-label={n.delete} title={n.delete}><Trash2 size={14} /></button>
                  </span>
                </div>
              ))}
              {!items.length && !loading && <p className="bell-empty muted">{nl(n.empty)}</p>}
              {loading && <div className="center" style={{ padding: 14 }}><span className="spinner" /></div>}
            </div>
            {hasMore && <button className="btn sm ghost bell-more" disabled={loading} onClick={() => load(items[items.length - 1]?.created_at)}>{n.more}</button>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

