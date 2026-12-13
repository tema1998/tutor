import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, Animated, Easing, Image, Platform, Pressable, RefreshControl, ScrollView, ScrollViewProps, StyleProp, Text, TextInput,
  TextInputProps, TextProps, TextStyle, View, ViewStyle,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Ellipse, G, Path } from "react-native-svg";
import { t } from "./i18n";
import { QUOTES } from "./quotes";
import { fonts, Palette, radius, useStyles, useTheme } from "./theme";

export type IconName = React.ComponentProps<typeof Feather>["name"];
export const Icon = Feather;

export const tap = () => { Haptics.selectionAsync().catch(() => {}); };

/* ---------- typography ---------- */

type Variant = "h1" | "h2" | "h3" | "title" | "body" | "medium" | "small" | "eyebrow" | "big";
export function Txt({ v = "body", muted, accent, style, ...rest }: TextProps & { v?: Variant; muted?: boolean; accent?: boolean }) {
  const st = useStyles(makeText);
  const { c } = useTheme();
  return <Text {...rest} style={[st[v], muted && { color: c.muted }, accent && { color: c.accentStrong }, style]} />;
}
const makeText = (c: Palette) => ({
  h1: { fontFamily: fonts.display, fontSize: 34, lineHeight: 38, letterSpacing: -1.8, color: c.fg },
  h2: { fontFamily: fonts.display, fontSize: 26, lineHeight: 30, letterSpacing: -1.2, color: c.fg },
  h3: { fontFamily: fonts.display, fontSize: 20, lineHeight: 25, letterSpacing: -0.7, color: c.fg },
  big: { fontFamily: fonts.display, fontSize: 28, lineHeight: 32, letterSpacing: -1.2, color: c.fg },
  title: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22, letterSpacing: -0.2, color: c.fg },
  body: { fontFamily: fonts.body, fontSize: 15, lineHeight: 22, color: c.fg },
  medium: { fontFamily: fonts.medium, fontSize: 15, lineHeight: 21, color: c.fg },
  small: { fontFamily: fonts.body, fontSize: 13, lineHeight: 19, color: c.muted },
  eyebrow: { fontFamily: fonts.mono, fontSize: 11, lineHeight: 16, letterSpacing: 0.9, color: c.muted },
});

/* ---------- layout ---------- */

/** Scrollable tab screen with a big editorial header (eyebrow + title + lead), pull-to-refresh. */
export function Screen({ eyebrow, title, lead, right, children, onRefresh, scroll = true, topInset = true, contentStyle, ...rest }: {
  eyebrow?: string; title?: string; lead?: string; right?: React.ReactNode; children: React.ReactNode;
  onRefresh?: () => Promise<unknown>; scroll?: boolean; topInset?: boolean; contentStyle?: StyleProp<ViewStyle>;
} & ScrollViewProps) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [refreshing, setRefreshing] = useState(false);
  const header = (title || eyebrow) ? (
    <View style={{ flexDirection: "row", alignItems: "flex-start", marginBottom: 22, gap: 12 }}>
      <FadeIn style={{ flex: 1 }}>
        {eyebrow ? <Txt v="eyebrow" accent style={{ marginBottom: 10 }}>{eyebrow}</Txt> : null}
        {title ? <Txt v="h1">{title}</Txt> : null}
        {lead ? <Txt v="small" style={{ marginTop: 10, fontSize: 14 }}>{lead}</Txt> : null}
      </FadeIn>
      {right}
    </View>
  ) : null;
  const pad = [{ paddingHorizontal: 20, paddingTop: (topInset ? insets.top : 0) + 18, paddingBottom: 32 }, contentStyle];
  if (!scroll) return <View style={[{ flex: 1, backgroundColor: c.bg }, ...pad]}>{header}{children}</View>;
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={pad} keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? (
        <RefreshControl refreshing={refreshing} tintColor={c.accent} colors={[c.accent]} progressBackgroundColor={c.card}
          progressViewOffset={topInset ? insets.top : 0}
          onRefresh={async () => { setRefreshing(true); try { await onRefresh(); } finally { setRefreshing(false); } }} />
      ) : undefined}
      {...rest}
    >
      {header}
      {children}
    </ScrollView>
  );
}

export function Card({ children, style, tone = "card", onPress }: {
  children: React.ReactNode; style?: StyleProp<ViewStyle>; tone?: "card" | "surface" | "accent"; onPress?: () => void;
}) {
  const { c } = useTheme();
  const base: ViewStyle = {
    backgroundColor: tone === "accent" ? c.accent : tone === "surface" ? c.surface : c.card,
    borderColor: tone === "accent" ? c.accent : c.line, borderWidth: 1, borderRadius: radius.lg, padding: 18, overflow: "hidden",
  };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable onPress={() => { tap(); onPress(); }} accessibilityRole="button"
      style={({ pressed }) => [base, style, pressed && { opacity: 0.85, transform: [{ scale: 0.985 }] }]}>
      {children}
    </Pressable>
  );
}

export function Section({ title, action, onAction, children, style }: {
  title: string; action?: string; onAction?: () => void; children: React.ReactNode; style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ marginTop: 28 }, style]}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <Txt v="title">{title}</Txt>
        {action ? <Txt v="small" accent onPress={onAction} style={{ fontFamily: fonts.medium }}>{action}</Txt> : null}
      </View>
      {children}
    </View>
  );
}

export function Row({ children, style, gap = 10 }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: "row", alignItems: "center", gap }, style]}>{children}</View>;
}

export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return <View style={[{ height: 1, backgroundColor: c.line }, style]} />;
}

/** Fade + slide-up entrance; `delay` staggers lists. */
export function FadeIn({ children, delay = 0, style }: { children: React.ReactNode; delay?: number; style?: StyleProp<ViewStyle> }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 380, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [v, delay]);
  return (
    <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
}

/* ---------- controls ---------- */

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "dark";
export function Button({ title, onPress, disabled, loading, variant = "primary", icon, iconRight, small, style }: {
  title: string; onPress: () => void; disabled?: boolean; loading?: boolean; variant?: BtnVariant;
  icon?: IconName; iconRight?: IconName; small?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  const scale = useRef(new Animated.Value(1)).current;
  const spring = (to: number) => Animated.spring(scale, { toValue: to, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  const bg = { primary: c.accent, secondary: c.card, ghost: "transparent", danger: "transparent", dark: c.fg }[variant];
  const border = { primary: c.accent, secondary: c.line, ghost: "transparent", danger: c.danger, dark: c.fg }[variant];
  const fg = { primary: c.onAccent, secondary: c.fg, ghost: c.accentStrong, danger: c.danger, dark: c.bg }[variant];
  const off = disabled || loading;
  return (
    <Animated.View style={[{ transform: [{ scale }] }, style]}>
      <Pressable
        onPress={() => { tap(); onPress(); }} disabled={off} onPressIn={() => spring(0.97)} onPressOut={() => spring(1)}
        accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!off, busy: !!loading }}
        style={{
          backgroundColor: bg, borderColor: border, borderWidth: 1, borderRadius: radius.md,
          minHeight: small ? 42 : 54, paddingHorizontal: small ? 16 : 20, flexDirection: "row",
          alignItems: "center", justifyContent: "center", gap: 10, opacity: disabled ? 0.5 : 1,
        }}
      >
        {loading ? <ActivityIndicator color={fg} /> : (
          <>
            {icon ? <Feather name={icon} size={small ? 16 : 18} color={fg} /> : null}
            <Text style={{ color: fg, fontFamily: fonts.semibold, fontSize: small ? 14 : 15, letterSpacing: -0.1 }}>{title}</Text>
            {iconRight ? <Feather name={iconRight} size={small ? 16 : 18} color={fg} /> : null}
          </>
        )}
      </Pressable>
    </Animated.View>
  );
}

export function IconButton({ name, onPress, label, color, size = 20, style }: {
  name: IconName; onPress: () => void; label: string; color?: string; size?: number; style?: StyleProp<ViewStyle>;
}) {
  const { c } = useTheme();
  return (
    <Pressable onPress={() => { tap(); onPress(); }} accessibilityLabel={label} accessibilityRole="button" hitSlop={8}
      style={({ pressed }) => [{ width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
        pressed && { backgroundColor: c.cardStrong }, style]}>
      <Feather name={name} size={size} color={color ?? c.fg} />
    </Pressable>
  );
}

/** Text input with a floating label, like the website's `.field`. */
export function Field({ label, secure, error, style, ...rest }: TextInputProps & { label: string; secure?: boolean; error?: boolean }) {
  const { c } = useTheme();
  const [focus, setFocus] = useState(false);
  const [hidden, setHidden] = useState(true);
  const up = useRef(new Animated.Value(rest.value ? 1 : 0)).current;
  const raised = focus || !!rest.value;
  useEffect(() => { Animated.timing(up, { toValue: raised ? 1 : 0, duration: 150, useNativeDriver: true }).start(); }, [raised, up]);
  return (
    <View style={[{ marginBottom: 12 }, style as ViewStyle]}>
      <View style={{
        borderWidth: 1, borderRadius: radius.md, backgroundColor: c.card, height: 60, justifyContent: "flex-end",
        borderColor: error ? c.danger : focus ? c.accent : c.line,
      }}>
        <Animated.Text numberOfLines={1} style={{
          position: "absolute", left: 16, top: 19, fontFamily: fonts.body, fontSize: 16, color: focus ? c.accentStrong : c.muted,
          transformOrigin: "left", transform: [
            { translateY: up.interpolate({ inputRange: [0, 1], outputRange: [0, -11] }) },
            { scale: up.interpolate({ inputRange: [0, 1], outputRange: [1, 0.76] }) },
          ],
        } as TextStyle}>{label}</Animated.Text>
        <TextInput
          {...rest}
          accessibilityLabel={label}
          secureTextEntry={secure && hidden}
          onFocus={(e) => { setFocus(true); rest.onFocus?.(e); }}
          onBlur={(e) => { setFocus(false); rest.onBlur?.(e); }}
          selectionColor={c.accent} cursorColor={c.accent} placeholderTextColor={c.muted}
          style={{
            fontFamily: fonts.body, fontSize: 16, color: c.fg, paddingLeft: 16, paddingBottom: 9, paddingTop: 0, height: 38,
            paddingRight: secure ? 52 : 16, ...(Platform.OS === "web" ? { outlineStyle: "none" } : {}),
          } as TextStyle}
        />
        {secure ? (
          <IconButton name={hidden ? "eye" : "eye-off"} size={18} color={c.muted} onPress={() => setHidden(!hidden)}
            label={hidden ? t.auth.showPassword : t.auth.hidePassword} style={{ position: "absolute", right: 6, top: 8 }} />
        ) : null}
      </View>
    </View>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <Pressable onPress={() => { tap(); onChange(!checked); }} accessibilityRole="checkbox" accessibilityState={{ checked }}
      style={{ flexDirection: "row", gap: 12, alignItems: "flex-start", marginVertical: 10 }}>
      <View style={{
        width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, marginTop: 1, alignItems: "center", justifyContent: "center",
        borderColor: checked ? c.accent : c.muted, backgroundColor: checked ? c.accent : c.card,
      }}>
        {checked ? <Feather name="check" size={14} color={c.onAccent} /> : null}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

/** Pill-style segmented control. */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", backgroundColor: c.surface, borderRadius: radius.md, padding: 4, borderWidth: 1, borderColor: c.line }}>
      {options.map(([k, label]) => {
        const on = k === value;
        return (
          <Pressable key={k} onPress={() => { tap(); onChange(k); }} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={{
              flex: 1, paddingVertical: 10, borderRadius: radius.sm + 2, alignItems: "center",
              backgroundColor: on ? c.card : "transparent", borderWidth: 1, borderColor: on ? c.line : "transparent",
            }}>
            <Text numberOfLines={1} style={{ fontFamily: on ? fonts.semibold : fonts.medium, fontSize: 14, color: on ? c.fg : c.muted }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ProgressBar({ value, color, height = 6, style }: { value: number; color?: string; height?: number; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const w = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(w, { toValue: Math.max(0, Math.min(1, value)), duration: 600, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [value, w]);
  return (
    <View style={[{ height, backgroundColor: c.line, borderRadius: height, overflow: "hidden" }, style]}>
      <Animated.View style={{
        height, borderRadius: height, backgroundColor: color ?? c.accent,
        width: w.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }),
      }} />
    </View>
  );
}

export function Badge({ label, color, bg, icon }: { label: string; color?: string; bg?: string; icon?: IconName }) {
  const { c } = useTheme();
  const fg = color ?? c.accentStrong;
  return (
    <View style={{
      flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: bg ?? c.accentSoft,
      paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill, alignSelf: "flex-start",
    }}>
      {icon ? <Feather name={icon} size={12} color={fg} /> : null}
      <Text style={{ color: fg, fontFamily: fonts.medium, fontSize: 12 }}>{label}</Text>
    </View>
  );
}

export function Avatar({ name, uri, size = 44 }: { name: string; uri?: string | null; size?: number }) {
  const { c } = useTheme();
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "S";
  if (uri) return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.surface }} />;
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line,
      alignItems: "center", justifyContent: "center",
    }}>
      <Text style={{ fontFamily: fonts.display, fontSize: size * 0.36, color: c.accentStrong }}>{initials}</Text>
    </View>
  );
}

/* ---------- states ---------- */

export function Loading() {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: c.bg }}>
      <ActivityIndicator size="large" color={c.accent} />
    </View>
  );
}

export function Message({ icon = "inbox", title, text, action, onAction }: {
  icon?: IconName; title: string; text?: string; action?: string; onAction?: () => void;
}) {
  const { c } = useTheme();
  return (
    <FadeIn style={{ alignItems: "center", paddingVertical: 36, paddingHorizontal: 16, gap: 10 }}>
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: c.accentSoft, alignItems: "center", justifyContent: "center", marginBottom: 6 }}>
        <Feather name={icon} size={26} color={c.accentStrong} />
      </View>
      <Txt v="h3" style={{ textAlign: "center" }}>{title}</Txt>
      {text ? <Txt v="small" style={{ textAlign: "center", fontSize: 14 }}>{text}</Txt> : null}
      {action && onAction ? <Button title={action} onPress={onAction} small variant="secondary" style={{ marginTop: 8 }} /> : null}
    </FadeIn>
  );
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, justifyContent: "center", backgroundColor: c.bg }}>
      <Message icon="wifi-off" title={t.common.loadFailed} action={t.common.retry} onAction={onRetry} />
    </View>
  );
}

export function Banner({ text, tone = "danger" }: { text: string | null; tone?: "danger" | "ok" }) {
  const { c } = useTheme();
  if (!text) return null;
  const fg = tone === "ok" ? c.ok : c.danger;
  return (
    <FadeIn style={{ flexDirection: "row", gap: 10, backgroundColor: tone === "ok" ? c.okSoft : c.dangerSoft, borderRadius: radius.md, padding: 12, marginVertical: 8 }}>
      <Feather name={tone === "ok" ? "check-circle" : "alert-circle"} size={18} color={fg} style={{ marginTop: 1 }} />
      <Text accessibilityLiveRegion="polite" style={{ flex: 1, color: fg, fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 }}>{text}</Text>
    </FadeIn>
  );
}

/* ---------- brand ---------- */

const S_PATH = "M23 9.5C21.5 7.5 19 6.5 16 6.5c-4 0-6.5 2-6.5 4.8 0 6.4 13.5 3.6 13.5 10 0 2.9-2.8 4.9-7 4.9-3.2 0-5.8-1.1-7.5-3.2M25 5l2-2";

export function Logo({ size = 28 }: { size?: number }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: size * 0.25 }} accessible accessibilityLabel="Skillio">
      <Svg width={size} height={size} viewBox="0 0 32 32">
        <Path d={S_PATH} stroke={c.accent} strokeWidth={3} fill="none" strokeLinecap="square" />
      </Svg>
      <Text style={{ fontFamily: fonts.logo, fontSize: size, letterSpacing: -size * 0.075, color: c.fg, lineHeight: size * 1.2 }}>
        skillio<Text style={{ color: c.accent }}>.</Text>
      </Text>
    </View>
  );
}

/** The website's orbit illustration: slowly turning rings around the orange "S" core. */
export function Orbit({ size = 220, style }: { size?: number; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 60000, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [spin]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const core = size * 0.31;
  return (
    <View style={[{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} viewBox="0 0 600 600" style={{ position: "absolute" }}>
        <Circle cx={300} cy={300} r={249} stroke={c.line} strokeDasharray="2 6" strokeWidth={2} fill="none" />
        <Path d="M300 22v556M22 300h556" stroke={c.line} strokeWidth={1.4} />
        <Circle cx={300} cy={51} r={7} fill={c.fg} />
        <Circle cx={549} cy={300} r={6} fill={c.fg} />
      </Svg>
      <Animated.View style={{ position: "absolute", width: size, height: size, transform: [{ rotate }] }}>
        <Svg width={size} height={size} viewBox="0 0 600 600">
          <G stroke={c.fg} strokeWidth={1.6} opacity={0.55} fill="none">
            {[0, 30, 60, 90, 120, 150].map((a) => <Ellipse key={a} cx={300} cy={300} rx={233} ry={89} transform={`rotate(${a} 300 300)`} />)}
          </G>
        </Svg>
      </Animated.View>
      <View style={{
        width: core, height: core, borderRadius: core / 2, backgroundColor: c.accent, alignItems: "center", justifyContent: "center",
        transform: [{ rotate: "-12deg" }],
      }}>
        <Svg width={core * 0.63} height={core * 0.63} viewBox="0 0 100 100">
          <Path d="M70 32c-4.5-6-11.5-9-20-9-11.5 0-19 5.8-19 14 0 18.5 39 10.5 39 29 0 8.5-8 14-20 14-9.5 0-17-3.3-22-9.3" stroke={c.onAccent} strokeWidth={8} fill="none" />
        </Svg>
      </View>
      <View style={{
        position: "absolute", top: size * 0.22, left: size * 0.17, width: size * 0.06, height: size * 0.06, borderRadius: size,
        backgroundColor: c.accent, borderWidth: size * 0.018, borderColor: c.bg,
      }} />
    </View>
  );
}

/** Orange motivational quote card; the arrows flip through quotes. */
export function QuoteCard() {
  const { c } = useTheme();
  const [pos, setPos] = useState(() => Math.floor(Math.random() * QUOTES.length));
  const fade = useRef(new Animated.Value(1)).current;
  const step = (d: number) => {
    Animated.timing(fade, { toValue: 0, duration: 120, useNativeDriver: true }).start(() => {
      setPos((p) => (p + d + QUOTES.length) % QUOTES.length);
      Animated.timing(fade, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    });
  };
  const q = QUOTES[pos];
  return (
    <Card tone="accent" style={{ padding: 22, paddingTop: 14 }}>
      <Text style={{ position: "absolute", right: -8, bottom: -70, fontFamily: fonts.logo, fontSize: 200, color: c.onAccent, opacity: 0.08 }}>S</Text>
      <Row style={{ justifyContent: "space-between" }}>
        <Text style={{ fontFamily: fonts.mono, fontSize: 11, letterSpacing: 0.9, color: c.onAccent }}>{t.home.quote}</Text>
        <Row gap={0}>
          <IconButton name="chevron-left" label={t.common.back} color={c.onAccent} size={18} onPress={() => step(-1)} />
          <IconButton name="chevron-right" label={t.common.forward} color={c.onAccent} size={18} onPress={() => step(1)} />
        </Row>
      </Row>
      <Animated.View style={{ opacity: fade }}>
        <Text style={{ fontFamily: fonts.display, fontSize: 21, lineHeight: 27, letterSpacing: -0.7, color: c.onAccent, marginTop: 4, marginBottom: 12 }}>
          «{q.text}»
        </Text>
        <Text style={{ fontFamily: fonts.medium, fontSize: 13, color: c.onAccent, opacity: 0.75 }}>— {q.author}</Text>
      </Animated.View>
    </Card>
  );
}

/** Small stat tile: icon + mono label + big value. */
export function StatTile({ icon, label, value, style }: { icon: IconName; label: string; value: string | number; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return (
    <Card style={[{ flex: 1, padding: 16 }, style]}>
      <Row gap={6}><Feather name={icon} size={13} color={c.accentStrong} /><Txt v="eyebrow" numberOfLines={1}>{label.toUpperCase()}</Txt></Row>
      <Txt v="big" style={{ marginTop: 10 }} numberOfLines={1} adjustsFontSizeToFit>{value}</Txt>
    </Card>
  );
}

export const SUBJECT_ICONS: Record<string, IconName> = { math: "hash", russian: "book-open", physics: "zap" };
export const subjectIcon = (id: string): IconName => SUBJECT_ICONS[id] ?? "layers";
