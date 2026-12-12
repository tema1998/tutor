import { motion } from "framer-motion";
import { Keyboard } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { useI18n } from "../i18n";
import { useInbox, type Prefs } from "../inbox";
import { useToast } from "../toast";

function Switch({ on, onChange, label, hint }: { on: boolean; onChange: () => void; label: string; hint: string }) {
  return (
    <button type="button" className={"pref-row"} role="switch" aria-checked={on} onClick={onChange}>
      <span className={"switch" + (on ? " on" : "")} aria-hidden><span /></span>
      <span className="pref-copy"><b>{label}</b><small className="muted">{hint}</small></span>
    </button>
  );
}

/** The "Уведомления" panel on the settings page + a shortcut hint card. */
export default function NotificationPrefs() {
  const { t } = useI18n();
  const s = t.settings;
  const toast = useToast();
  const { setHelpOpen } = useInbox();
  const [prefs, setPrefs] = useState<Prefs | null>(null);

  useEffect(() => {
    api<Prefs>("/me/notification-settings").then(setPrefs).catch(() => {});
  }, []);

  const flip = async (key: keyof Prefs) => {
    if (!prefs) return;
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    try {
      setPrefs(await api<Prefs>("/me/notification-settings", { method: "PATCH", body: { [key]: next[key] } }));
      toast(s.prefsSaved);
    } catch (e) {
      setPrefs(prefs);
      toast(e instanceof ApiError ? e.message : t.common.error, "err");
    }
  };

  return (
    <>
      <motion.div className="glass panel" id="notification-prefs" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
        <span className="panel-label mono">{s.prefsLabel}</span><h3>{s.prefsTitle}</h3>
        <p className="muted">{s.prefsLead}</p>
        <div className="prefs">
          <Switch on={prefs?.product_inapp ?? true} onChange={() => flip("product_inapp")} label={s.prefsInapp} hint={s.prefsInappHint} />
          <Switch on={prefs?.product_email ?? false} onChange={() => flip("product_email")} label={s.prefsEmail} hint={s.prefsEmailHint} />
        </div>
      </motion.div>
      <motion.div className="glass panel" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.28 }}>
        <span className="panel-label mono">{s.shortcutsLabel}</span><h3>{s.shortcutsTitle}</h3>
        <p className="muted">{s.shortcutsLead}</p>
        <button className="btn glass-btn" onClick={() => setHelpOpen(true)}><Keyboard size={16} /> {s.shortcutsOpen}</button>
      </motion.div>
    </>
  );
}
