import React, { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../api";
import { colors } from "../theme";
import type { Stats } from "../types";
import { pct } from "../types";
import { Card, Loading, Muted, Screen } from "../ui";

const STATUS_COLOR = { new: colors.muted, weak: colors.bad, medium: colors.accent, strong: colors.ok };
const STATUS_LABEL = { new: "новая", weak: "слабая", medium: "средняя", strong: "сильная" };

export default function StatsScreen() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(() => { api<Stats>("/stats").then(setStats).catch(() => setStats(null)); }, []);
  useEffect(load, [load]);

  if (!stats) return <Loading />;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: 16 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); load(); setRefreshing(false); }} />}>
        <View style={st.row}>
          <Card style={st.tile}>
            <Text style={st.big}>🔥 {stats.streak}</Text>
            <Muted>дней подряд</Muted>
          </Card>
          <Card style={st.tile}>
            <Text style={st.big}>{stats.today}</Text>
            <Muted>сегодня</Muted>
          </Card>
          <Card style={st.tile}>
            <Text style={st.big}>{pct(stats.accuracy)}</Text>
            <Muted>точность</Muted>
          </Card>
        </View>
        <Card>
          <Text style={st.h}>Всего</Text>
          <Muted>{stats.total} ответов · {stats.week} за неделю</Muted>
        </Card>
        {stats.subjects.map((s) => (
          <Card key={s.id}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={st.name}>{s.name}</Text>
              <Text style={st.acc}>{pct(s.accuracy)}</Text>
            </View>
            <Muted>{s.total} ответов{s.forecast != null ? ` · прогноз ${s.forecast}` : ""}</Muted>
            {s.topics.filter((t) => t.total > 0).map((t) => (
              <View key={t.id} style={st.topicRow}>
                <Text style={st.topicTitle} numberOfLines={1}>{t.title}</Text>
                <Text style={{ color: STATUS_COLOR[t.status], fontSize: 13 }}>{STATUS_LABEL[t.status]} · {pct(t.accuracy)}</Text>
              </View>
            ))}
          </Card>
        ))}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: "row", gap: 8 },
  tile: { flex: 1, alignItems: "center" },
  big: { fontSize: 24, fontWeight: "800", color: colors.text },
  h: { fontSize: 16, fontWeight: "700", color: colors.text, marginBottom: 4 },
  name: { fontSize: 17, fontWeight: "700", color: colors.text },
  acc: { fontSize: 17, fontWeight: "700", color: colors.primary },
  topicRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8, gap: 8 },
  topicTitle: { flex: 1, color: colors.text, fontSize: 14 },
});
