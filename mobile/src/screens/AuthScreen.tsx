import React, { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { colors } from "../theme";
import { Button, ErrorText, Field, Muted } from "../ui";

export default function AuthScreen() {
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<"login" | "register" | "forgot">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null); setInfo(null); setBusy(true);
    try {
      if (mode === "login") {
        await signIn(email.trim(), password);
      } else if (mode === "register") {
        setInfo(await signUp(email.trim(), password));
      } else {
        const r = await api<{ detail: string }>("/auth/forgot-password", { body: { email: email.trim() } });
        setInfo(r.detail);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Нет соединения с сервером");
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={st.wrap} keyboardShouldPersistTaps="handled">
        <Text style={st.logo}>Nova</Text>
        <Muted style={{ textAlign: "center", marginBottom: 24 }}>Умная подготовка к экзаменам</Muted>
        <View style={st.card}>
          <Field label="Email или логин" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
          {mode !== "forgot" && (
            <Field label="Пароль" value={password} onChangeText={setPassword} secureTextEntry />
          )}
          <ErrorText text={error} />
          {info ? <Text style={st.info}>{info}</Text> : null}
          <Button
            disabled={busy || !email.trim() || (mode !== "forgot" && password.length < 8)}
            title={busy ? "…" : mode === "login" ? "Войти" : mode === "register" ? "Создать аккаунт" : "Отправить письмо"}
            onPress={submit}
          />
        </View>
        <View style={{ flexDirection: "row", justifyContent: "center", gap: 24, marginTop: 16 }}>
          {mode !== "login" && <Muted onPress={() => { setMode("login"); setError(null); setInfo(null); }} style={st.link}>Вход</Muted>}
          {mode !== "register" && <Muted onPress={() => { setMode("register"); setError(null); setInfo(null); }} style={st.link}>Регистрация</Muted>}
          {mode !== "forgot" && <Muted onPress={() => { setMode("forgot"); setError(null); setInfo(null); }} style={st.link}>Забыли пароль?</Muted>}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  wrap: { flexGrow: 1, justifyContent: "center", padding: 24 },
  logo: { fontSize: 40, fontWeight: "800", color: colors.primary, textAlign: "center" },
  card: { backgroundColor: colors.card, borderRadius: 16, padding: 20, borderWidth: 1, borderColor: colors.border },
  info: { color: colors.ok, marginVertical: 8 },
  link: { fontSize: 15, color: colors.primary },
});
