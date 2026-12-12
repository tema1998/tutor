import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import en from "./en";
import ru, { type Dict } from "./ru";

export type Lang = "ru" | "en";
export const LANGS: Record<Lang, string> = { ru: "Русский", en: "English" };
export const dicts: Record<Lang, Dict> = { ru, en };

const isLang = (v: unknown): v is Lang => v === "ru" || v === "en";

function detect(): Lang {
  const saved = localStorage.getItem("lang");
  if (isLang(saved)) return saved;
  return /^(ru|be|uk|kk)\b/i.test(navigator.language) ? "ru" : "en";
}

let current: Lang = detect();
document.documentElement.lang = current;
/** Current language for code outside React (API client). */
export const getLang = () => current;

type Ctx = { lang: Lang; t: Dict; locale: string; setLang: (l: Lang) => void };
const I18nCtx = createContext<Ctx>(null!);
export const useI18n = () => useContext(I18nCtx);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState(current);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const setLang = useCallback((l: Lang) => {
    current = l;
    localStorage.setItem("lang", l);
    setState(l);
  }, []);
  const value = useMemo(() => ({ lang, t: dicts[lang], locale: lang === "ru" ? "ru-RU" : "en-US", setLang }), [lang, setLang]);
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

/** Renders "\n" in a translation as <br />. */
export const nl = (s: string) => s.split("\n").flatMap((p, i) => (i ? [<br key={i} />, p] : [p]));
