import React, { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { api, ApiError } from "../api";
import { Role, useAuth } from "../auth";
import { APP_VERSION, BUILD_TIME } from "../config";
import { googleAvailable, GoogleError } from "../google";
import { openWeb } from "../hooks";
import { t } from "../i18n";
import { fonts, radius, useTheme } from "../theme";
import { Banner, Button, Card, Checkbox, Field, FadeIn, Icon, IconButton, IconName, Logo, Message, Orbit, Row, Segmented, tap, Txt } from "../ui";

type Mode = "login" | "register" | "forgot";
const a = t.auth;

export default function AuthScreen() {
  const { signIn, signUp, signInWithGoogle } = useAuth();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>("login");
  const [role, setRole] = useState<Role>("student");
  const [f, setF] = useState({ email: "", password: "", password2: "" });
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState<"form" | "google" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [google, setGoogle] = useState(false);

  useEffect(() => { googleAvailable().then(setGoogle); }, []);

  const reg = mode === "register";
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const go = (m: Mode) => { setMode(m); setError(null); setInfo(null); setUnverified(false); };
  const fail = (e: unknown) =>
    setError(e instanceof ApiError ? e.message : e instanceof GoogleError ? (e.code === "play_services" ? a.googlePlayServices : a.googleError) : t.common.noConnection);

  const submit = async () => {
    setError(null); setInfo(null);
    const email = f.email.trim();
    if (reg && !terms) return setError(a.consentToast);
    if (reg && f.password !== f.password2) return setError(a.passwordsMismatch);
    setBusy("form");
    try {
      if (mode === "login") await signIn(email, f.password);
      else if (reg) { await signUp({ email, password: f.password, role }); setSent(email); }
      else { await api("/auth/forgot-password", { body: { email } }); setInfo(a.resetSent(email)); }
    } catch (e) {
      setUnverified(e instanceof ApiError && e.status === 403);
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const withGoogle = async () => {
    setError(null); setInfo(null);
    if (reg && !terms) return setError(a.consentToast);
    setBusy("google");
    try {
      await signInWithGoogle({ role, acceptTerms: reg && terms });
    } catch (e) {
      if (e instanceof ApiError && e.message === "consent_required") { go("register"); setError(a.consentRequired); }
      else fail(e);
    } finally {
      setBusy(null);
    }
  };

  const resend = async () => {
    try {
      await api("/auth/resend-verification", { body: { email: sent ?? f.email.trim() } });
      setInfo(a.resent); setError(null);
    } catch (e) { fail(e); }
  };

  if (sent) return (
    <View style={{ flex: 1, backgroundColor: c.bg, padding: 24, paddingTop: insets.top + 24, justifyContent: "center" }}>
      <Message icon="mail" title={a.sentTitle} text={a.sentText(sent)} />
      <Banner text={info} tone="ok" />
      <Banner text={error} />
      <Button title={a.resend} variant="secondary" onPress={resend} style={{ marginBottom: 10 }} />
      <Button title={a.backToLogin} variant="ghost" onPress={() => { setSent(null); go("login"); }} />
    </View>
  );

  const canSubmit = !!f.email.trim() && (mode === "forgot" || f.password.length >= (reg ? 8 : 1));

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 28 }} keyboardShouldPersistTaps="handled">
        <Row style={{ justifyContent: "space-between", marginBottom: 18 }}>
          <Logo size={28} />
          {mode === "forgot" ? <IconButton name="x" label={a.backToLogin} onPress={() => go("login")} /> : null}
        </Row>

        {mode !== "forgot" && (
          <FadeIn>
            <Card tone="surface" style={{ minHeight: 210, padding: 22, marginBottom: 22 }}>
              <Txt v="eyebrow">{a.eyebrow}</Txt>
              <Txt v="h2" style={{ marginTop: 16, maxWidth: "70%" }}>
                {a.hero}{"\n"}<Text style={{ color: c.accentStrong }}>{a.heroAccent}</Text>
              </Txt>
              <Orbit size={190} style={{ position: "absolute", right: -48, bottom: -52 }} />
            </Card>
          </FadeIn>
        )}

        {mode !== "forgot" && (
          <Segmented<Mode> value={mode} onChange={go} options={[["login", a.loginTab], ["register", a.registerTab]]} />
        )}

        <FadeIn key={mode} style={{ marginTop: 24 }}>
          <Txt v="h2">{reg ? a.regTitle : mode === "login" ? a.loginTitle : a.forgotTitle}</Txt>
          <Txt v="small" style={{ marginTop: 8, marginBottom: 20, fontSize: 15 }}>{reg ? a.regLead : mode === "login" ? a.loginLead : a.forgotLead}</Txt>

          {reg && (
            <View style={{ flexDirection: "row", gap: 10, marginBottom: 18 }} accessibilityRole="radiogroup">
              <RoleCard icon="award" title={a.roleStudent} hint={a.roleStudentHint} on={role === "student"} onPress={() => setRole("student")} />
              <RoleCard icon="heart" title={a.roleParent} hint={a.roleParentHint} on={role === "parent"} onPress={() => setRole("parent")} />
            </View>
          )}

          {google && mode !== "forgot" && (
            <>
              <GoogleButton onPress={withGoogle} loading={busy === "google"} disabled={!!busy} />
              <Row style={{ marginVertical: 20 }}>
                <View style={{ flex: 1, height: 1, backgroundColor: c.line }} />
                <Txt v="small" style={{ fontSize: 15 }}>{a.orEmail}</Txt>
                <View style={{ flex: 1, height: 1, backgroundColor: c.line }} />
              </Row>
            </>
          )}

          <Field
            label={reg || mode === "forgot" ? a.email : a.emailOrLogin} value={f.email} onChangeText={set("email")}
            autoCapitalize="none" autoCorrect={false} keyboardType={mode === "login" ? "default" : "email-address"}
            autoComplete={mode === "login" ? "username" : "email"} textContentType={mode === "login" ? "username" : "emailAddress"}
            returnKeyType={mode === "forgot" ? "send" : "next"} onSubmitEditing={mode === "forgot" && canSubmit ? submit : undefined}
          />
          {mode !== "forgot" && (
            <Field label={a.password} value={f.password} onChangeText={set("password")} secure
              autoComplete={reg ? "new-password" : "current-password"} textContentType={reg ? "newPassword" : "password"}
              returnKeyType={reg ? "next" : "go"} onSubmitEditing={!reg && canSubmit ? submit : undefined} />
          )}
          {reg && (
            <>
              <Field label={a.password2} value={f.password2} onChangeText={set("password2")} secure autoComplete="new-password" />
              <Txt v="small" style={{ marginTop: -4, marginBottom: 6 }}>{a.passwordHint}</Txt>
              <Checkbox checked={terms} onChange={setTerms}>
                <Txt v="small">
                  {a.consent1}
                  <Text style={{ color: c.accentStrong }} onPress={() => openWeb("/legal/terms", c.bg)}>{a.consentTerms}</Text>
                  {a.consent2}
                  <Text style={{ color: c.accentStrong }} onPress={() => openWeb("/legal/privacy", c.bg)}>{a.consentPolicy}</Text>
                </Txt>
              </Checkbox>
            </>
          )}

          <Banner text={error} />
          <Banner text={info} tone="ok" />

          <Button
            title={reg ? a.register : mode === "login" ? a.login : a.sendLink} iconRight="arrow-right"
            onPress={submit} loading={busy === "form"} disabled={!canSubmit || !!busy} style={{ marginTop: 10 }}
          />
          {unverified && <Button title={a.resend} variant="secondary" onPress={resend} style={{ marginTop: 10 }} />}

          {mode === "login" && (
            <View style={{ alignItems: "center", marginTop: 20, gap: 12 }}>
              <Txt v="medium" accent onPress={() => go("forgot")} style={{ fontSize: 15 }}>{a.forgot}</Txt>
              <Txt v="small" style={{ textAlign: "center" }}>{a.childHint}</Txt>
            </View>
          )}
          {mode === "forgot" && <Button title={a.backToLogin} variant="ghost" icon="arrow-left" onPress={() => go("login")} style={{ marginTop: 8 }} />}
        </FadeIn>
        <Txt v="small" style={{ textAlign: "center", marginTop: 24, fontSize: 15 }}>{t.common.version(APP_VERSION, BUILD_TIME)}</Txt>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function RoleCard({ icon, title, hint, on, onPress }: { icon: IconName; title: string; hint: string; on: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable onPress={() => { tap(); onPress(); }} accessibilityRole="radio" accessibilityState={{ checked: on }}
      style={{
        flex: 1, padding: 14, borderRadius: radius.md, borderWidth: 1.5, gap: 6,
        borderColor: on ? c.accent : c.line, backgroundColor: on ? c.accentSoft : c.card,
      }}>
      <Row style={{ justifyContent: "space-between" }}>
        <Icon name={icon} size={20} color={on ? c.accentStrong : c.muted} />
        <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: on ? c.accent : c.line, alignItems: "center", justifyContent: "center" }}>
          {on ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent }} /> : null}
        </View>
      </Row>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 16, color: c.fg }}>{title}</Text>
      <Text style={{ fontFamily: fonts.body, fontSize: 15, color: c.muted }}>{hint}</Text>
    </Pressable>
  );
}

function GoogleButton({ onPress, loading, disabled }: { onPress: () => void; loading: boolean; disabled: boolean }) {
  const { c, dark } = useTheme();
  return (
    <Pressable onPress={() => { tap(); onPress(); }} disabled={disabled} accessibilityRole="button" accessibilityLabel={a.google}
      style={({ pressed }) => ({
        minHeight: 54, borderRadius: radius.md, borderWidth: 1, borderColor: dark ? c.line : c.fg,
        backgroundColor: dark ? c.card : c.fg, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12,
        opacity: disabled && !loading ? 0.5 : pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.98 : 1 }],
      })}>
      <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" }}>
        <Svg width={16} height={16} viewBox="0 0 48 48">
          <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
          <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
          <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
          <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
        </Svg>
      </View>
      {loading
        ? <ActivityIndicator color={dark ? c.fg : c.bg} />
        : <Text style={{ fontFamily: fonts.semibold, fontSize: 16, color: dark ? c.fg : c.bg }}>{a.google}</Text>}
    </Pressable>
  );
}
