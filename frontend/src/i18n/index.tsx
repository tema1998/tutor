import type { ReactNode } from "react";
import ru, { type Dict } from "./ru";

/** The interface is Russian-only; all texts live in one typed dictionary (ru.ts). */
const value: { t: Dict; locale: string } = { t: ru, locale: "ru-RU" };
export const dict = ru;
export const useI18n = () => value;
export const I18nProvider = ({ children }: { children: ReactNode }) => <>{children}</>;

/** Renders "\n" in a text as <br />. */
export const nl = (s: string) => s.split("\n").flatMap((p, i) => (i ? [<br key={i} />, p] : [p]));
