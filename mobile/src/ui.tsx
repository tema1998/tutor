import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, TextInputProps, View } from "react-native";
import { colors } from "./theme";

export function Screen({ children }: { children: React.ReactNode }) {
  return <View style={s.screen}>{children}</View>;
}

export function Card({ children, style }: { children: React.ReactNode; style?: object }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function Button({ title, onPress, disabled, ghost }: { title: string; onPress: () => void; disabled?: boolean; ghost?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [
      s.btn, ghost && s.btnGhost, (disabled || pressed) && { opacity: 0.6 },
    ]}>
      <Text style={[s.btnText, ghost && { color: colors.primary }]}>{title}</Text>
    </Pressable>
  );
}

export function Field(props: TextInputProps & { label: string }) {
  const { label, ...rest } = props;
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput style={s.input} placeholderTextColor={colors.muted} {...rest} />
    </View>
  );
}

export function Loading() {
  return <View style={s.center}><ActivityIndicator size="large" color={colors.primary} /></View>;
}

export function ErrorText({ text }: { text: string | null }) {
  if (!text) return null;
  return <Text style={s.error}>{text}</Text>;
}

export function Muted({ children, style, onPress }: { children: React.ReactNode; style?: object; onPress?: () => void }) {
  return <Text style={[s.muted, style]} onPress={onPress}>{children}</Text>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, borderRadius: 16, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: colors.border },
  btn: { backgroundColor: colors.primary, borderRadius: 12, paddingVertical: 14, alignItems: "center", marginTop: 8 },
  btnGhost: { backgroundColor: colors.primarySoft },
  btnText: { color: "#fff", fontWeight: "600", fontSize: 16 },
  label: { fontSize: 13, color: colors.muted, marginBottom: 6 },
  input: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: colors.text },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  error: { color: colors.bad, marginVertical: 8 },
  muted: { color: colors.muted, fontSize: 13 },
});
