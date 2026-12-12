import React, { useEffect, useState } from "react";
import { Alert, Linking, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, User } from "../api";
import { useAuth } from "../auth";
import { WEB_URL } from "../config";
import { colors } from "../theme";
import type { Limits } from "../types";
import { Button, Card, Field, Loading, Muted, Screen } from "../ui";

const quota = (label: string, q?: { limit: number | null; used: number; left: number | null }) =>
  q ? `${label}: ${q.used}${q.limit == null ? "" : ` / ${q.limit}`}` : null;

export default function ProfileScreen() {
  const { user, signOut } = useAuth();
  const [limits, setLimits] = useState<Limits | null>(null);
  const [name, setName] = useState(user?.full_name ?? "");
  const [saved, setSaved] = useState(false);

  useEffect(() => { api<Limits>("/me/limits").then(setLimits).catch(() => {}); }, []);

  if (!user) return <Loading />;

  const saveName = async () => {
    const u = await api<User>("/me", { method: "PATCH", body: { full_name: name } });
    setName(u.full_name); setSaved(true); setTimeout(() => setSaved(false), 2000);
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <Card>
          <Text style={st.name}>{user.full_name || user.email || user.username}</Text>
          <Muted>{user.email ?? `@${user.username}`} · {user.role === "student" ? "ученик" : "родитель"}</Muted>
        </Card>
        <Card>
          <Field label="Имя" value={name} onChangeText={setName} />
          <Button title={saved ? "Сохранено ✓" : "Сохранить"} ghost onPress={saveName} />
        </Card>
        {limits && (
          <Card>
            <Text style={st.h}>Тариф: {limits.plan.name}</Text>
            {[quota("Заданий в день", limits.daily_tasks), quota("Экзаменов в неделю", limits.weekly_exams), quota("AI-подсказок в день", limits.daily_ai)]
              .filter(Boolean).map((x) => <Muted key={x}>{x}</Muted>)}
            <Button title="Управление подпиской" onPress={() => Linking.openURL(`${WEB_URL}/app/billing`)} />
            <Muted style={{ marginTop: 6 }}>Оплата и смена тарифа — на сайте</Muted>
          </Card>
        )}
        <View style={{ marginTop: 8 }}>
          <Button title="Выйти" ghost onPress={() =>
            Alert.alert("Выход", "Выйти из аккаунта?", [
              { text: "Отмена", style: "cancel" },
              { text: "Выйти", style: "destructive", onPress: signOut },
            ])
          } />
        </View>
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  name: { fontSize: 22, fontWeight: "800", color: colors.text, marginBottom: 4 },
  h: { fontSize: 16, fontWeight: "700", color: colors.text, marginBottom: 6 },
});
