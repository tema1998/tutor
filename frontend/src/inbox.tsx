import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";

export type Notification = {
  id: string; kind: string; title: string; body: string; link: string; read_at: string | null; created_at: string;
};
export type NotifList = { items: Notification[]; unread: number; has_more: boolean };
export type ChangelogEntry = { id: string; tag: string; title: string; body: string; published_at: string; unread: boolean };
export type Prefs = { product_inapp: boolean; product_email: boolean };

type Ctx = {
  unread: number;
  changelog: number;
  refresh: () => void;
  decUnread: () => void;
  zeroUnread: () => void;
  zeroChangelog: () => void;
  paletteOpen: boolean;
  setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  helpOpen: boolean;
  setHelpOpen: React.Dispatch<React.SetStateAction<boolean>>;
};
const Ctx = createContext<Ctx>(null!);
export const useInbox = () => useContext(Ctx);

export const marked = (key: "palette" | "notifications") => {
  localStorage.setItem(`nova_used_${key}`, "1");
  window.dispatchEvent(new Event("nova:used"));
};
export const wasUsed = (key: "palette" | "notifications") => Boolean(localStorage.getItem(`nova_used_${key}`));

/** Badge data + overlays shared by every page inside the shell. Polls the summary endpoint. */
export function InboxProvider({ children }: { children: ReactNode }) {
  const [unread, setUnread] = useState(0);
  const [changelog, setChangelog] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const live = useRef(true);

  const refresh = useCallback(() => {
    api<{ unread: number; changelog: number }>("/me/inbox")
      .then((r) => { if (live.current) { setUnread(r.unread); setChangelog(r.changelog); } })
      .catch(() => {});
  }, []);

  useEffect(() => {
    live.current = true;
    refresh();
    const id = setInterval(() => { if (!document.hidden) refresh(); }, 45_000);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => { live.current = false; clearInterval(id); window.removeEventListener("focus", onFocus); };
  }, [refresh]);

  const decUnread = () => setUnread((n) => Math.max(0, n - 1));
  const zeroUnread = () => setUnread(0);
  const zeroChangelog = () => setChangelog(0);

  return (
    <Ctx.Provider value={{
      unread, changelog, refresh, decUnread, zeroUnread, zeroChangelog, paletteOpen, setPaletteOpen, helpOpen, setHelpOpen,
    }}>
      {children}
    </Ctx.Provider>
  );
}
