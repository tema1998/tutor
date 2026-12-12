import React, { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { api } from "../api";
import { colors } from "../theme";
import type { Subject } from "../types";
import { Card, Loading, Muted, Screen } from "../ui";

export default function SubjectsScreen({ navigation }: any) {
  const [subjects, setSubjects] = useState<Subject[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => {
    api<Subject[]>("/subjects").then(setSubjects).catch(() => setSubjects([]));
  }, []);
  useEffect(load, [load]);

  if (subjects === null) return <Loading />;

  return (
    <Screen>
      <FlatList
        data={subjects}
        keyExtractor={(s) => s.id}
        contentContainerStyle={{ padding: 16 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); load(); setRefreshing(false); }} />}
        ListEmptyComponent={<Muted>Пока нет предметов</Muted>}
        renderItem={({ item }) => (
          <Card>
            <Text style={st.name}>{item.name}</Text>
            <Muted>{item.tasks} заданий · {item.exams} вариантов экзамена</Muted>
            <Pressable style={st.start} onPress={() => navigation.navigate("Trainer", { subject: item.id, title: item.name })}>
              <Text style={st.startText}>Тренироваться</Text>
            </Pressable>
            {item.topics.length > 0 && (
              <View style={st.topics}>
                {item.topics.map((t) => (
                  <Pressable key={t.id} style={st.topic} disabled={!t.tasks}
                    onPress={() => navigation.navigate("Trainer", { subject: item.id, topic: t.id, title: t.title })}>
                    <Text style={[st.topicText, !t.tasks && { opacity: 0.4 }]}>{t.title} ({t.tasks})</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </Card>
        )}
      />
    </Screen>
  );
}

const st = StyleSheet.create({
  name: { fontSize: 20, fontWeight: "700", color: colors.text, marginBottom: 4 },
  start: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 10, alignItems: "center", marginTop: 12 },
  startText: { color: "#fff", fontWeight: "600" },
  topics: { marginTop: 12, gap: 4 },
  topic: { paddingVertical: 6 },
  topicText: { color: colors.primary, fontSize: 14 },
});
