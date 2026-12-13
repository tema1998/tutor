import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Platform, StyleSheet, useColorScheme } from "react-native";
import { storage as SecureStore } from "./storage";
import * as SystemUI from "expo-system-ui";

/** Same palette as the website (frontend/src/styles.css). */
const light = {
  bg: "#f4f2ec", fg: "#252620", muted: "#65665c", line: "#dcdcd2",
  card: "#faf9f5", cardStrong: "#eeede5", surface: "#eae9e1",
  accent: "#ef592f", accentStrong: "#b73d1b", onAccent: "#191b18",
  danger: "#b33232", ok: "#4b7256", warn: "#b7791f",
};
const dark: typeof light = {
  bg: "#191b18", fg: "#f0efe7", muted: "#aaaea0", line: "#383c33",
  card: "#20231e", cardStrong: "#2b2f27", surface: "#252920",
  accent: "#ff7950", accentStrong: "#ff9777", onAccent: "#191b18",
  danger: "#ff8b8b", ok: "#a2c394", warn: "#e8b45c",
};
export type Palette = typeof light & { accentSoft: string; okSoft: string; dangerSoft: string; warnSoft: string };

const soft = (p: typeof light, isDark: boolean): Palette => {
  const a = isDark ? "26" : "1a";
  return { ...p, accentSoft: p.accent + a, okSoft: p.ok + a, dangerSoft: p.danger + a, warnSoft: p.warn + a };
};

export const fonts = {
  /** Space Grotesk has no Cyrillic: like the website, Russian headings use Inter with tight tracking. */
  display: "Inter_500Medium",
  displayBold: "Inter_600SemiBold",
  logo: "SpaceGrotesk_600SemiBold",
  body: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
  mono: Platform.select({ android: "monospace", ios: "Menlo", default: "monospace" }),
};

export const radius = { sm: 6, md: 10, lg: 14, xl: 20, pill: 999 };
export const space = (n: number) => n * 4;

export type ThemePref = "system" | "light" | "dark";
type Theme = { c: Palette; dark: boolean; pref: ThemePref; setPref: (p: ThemePref) => void };

const K_THEME = "theme_pref";
const Ctx = createContext<Theme>(null as never);
export const useTheme = () => useContext(Ctx);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [pref, setPrefState] = useState<ThemePref>("system");
  useEffect(() => {
    SecureStore.getItemAsync(K_THEME).then((v) => { if (v === "light" || v === "dark") setPrefState(v); }).catch(() => {});
  }, []);
  const isDark = pref === "system" ? system === "dark" : pref === "dark";
  const value = useMemo<Theme>(() => ({
    c: soft(isDark ? dark : light, isDark), dark: isDark, pref,
    setPref: (p) => { setPrefState(p); SecureStore.setItemAsync(K_THEME, p).catch(() => {}); },
  }), [isDark, pref]);
  useEffect(() => { SystemUI.setBackgroundColorAsync(value.c.bg).catch(() => {}); }, [value.c.bg]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Theme-aware StyleSheet: `const st = useStyles(makeStyles)`, with `makeStyles = (c: Palette) => ({...})`. */
export function useStyles<T extends StyleSheet.NamedStyles<T>>(make: (c: Palette) => T): T {
  const { c } = useTheme();
  return useMemo(() => StyleSheet.create(make(c)), [c, make]);
}
