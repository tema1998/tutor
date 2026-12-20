import React from "react";
import { Pressable, View } from "react-native";
import { openWeb, useApi } from "../hooks";
import { t } from "../i18n";
import { fonts, useTheme } from "../theme";
import type { Stats, Subject } from "../types";
import { groupedTopics, pct } from "../types";
import { Button, Card, ErrorState, FadeIn, Icon, Loading, Row, Screen, Section, StatTile, subjectIcon, tap, Txt } from "../ui";

const s = t.subjects;

export default function SubjectScreen({ route, navigation }: any) {
  const { id } = route.params as { id: string };
  const { c } = useTheme();
  const subjects = useApi<Subject[]>("/subjects");
  const stats = useApi<Stats>("/stats");
  const STATUS = { new: c.muted, weak: c.danger, medium: c.warn, strong: c.ok };

  if (subjects.error && !subjects.data) return <ErrorState onRetry={subjects.reload} />;
  const subject = subjects.data?.find((x) => x.id === id);
  if (!subject) return <Loading />;
  const st = stats.data?.subjects.find((x) => x.id === id);
  const topicStats = Object.fromEntries((st?.topics ?? []).map((x) => [x.id, x]));
  const orderedTopics = groupedTopics(subject.topics);

  return (
    <Screen topInset={false} onRefresh={() => Promise.all([subjects.reload(), stats.reload()])}>
      <FadeIn>
        <Row gap={14}>
          <View style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: c.accent, alignItems: "center", justifyContent: "center" }}>
            <Icon name={subjectIcon(subject.id)} size={26} color={c.onAccent} />
          </View>
          <View style={{ flex: 1 }}>
            <Txt v="h1" style={{ fontSize: 30 }}>{subject.name}</Txt>
            <Txt v="small">{s.meta(subject.tasks, subject.exams)}</Txt>
          </View>
        </Row>
      </FadeIn>

      <FadeIn delay={60}>
        <Row style={{ marginTop: 20 }}>
          <StatTile icon="target" label={t.stats.accuracy} value={pct(st?.accuracy)} />
          <StatTile icon="trending-up" label={t.home.forecast} value={st?.forecast ?? "—"} />
        </Row>
        <Button title={s.trainAll} iconRight="play" disabled={!subject.tasks} style={{ marginTop: 14 }}
          onPress={() => navigation.navigate("Trainer", { subject: subject.id, title: subject.name })} />
      </FadeIn>

      {subject.topics.length > 0 && (
        <Section title={s.topics}>
          <Card style={{ paddingVertical: 4 }}>
            {orderedTopics.map((tp, i) => {
              const ts = topicStats[tp.id];
              const status = ts?.status ?? "new";
              return (
                <React.Fragment key={tp.id}>
                  {!!tp.chapter && (i === 0 || orderedTopics[i - 1].chapter !== tp.chapter) && (
                    <Txt v="eyebrow" style={{ color: c.accentStrong, paddingTop: 18, paddingBottom: 5 }}>{tp.chapter}</Txt>
                  )}
                  <Pressable
                    accessibilityRole="button" accessibilityLabel={`${s.theory}: ${tp.title}`}
                    onPress={() => { tap(); navigation.navigate("TopicTheory", { subject: subject.id, topic: tp.id }); }}
                    style={({ pressed }) => ({
                      flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14,
                      borderTopWidth: i ? 1 : 0, borderColor: c.line, opacity: pressed ? 0.6 : 1,
                    })}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: STATUS[status] }} />
                    <View style={{ flex: 1 }}>
                      <Txt v="medium" numberOfLines={2}>{tp.title}</Txt>
                      <Txt v="small">
                        {tp.tasks ? s.topicTasks(tp.tasks) : s.noTasks}
                        {ts && ts.total > 0 ? ` · ${t.stats.status[status]}` : ""}
                      </Txt>
                    </View>
                    {ts?.accuracy != null && <Txt v="small" style={{ fontFamily: fonts.medium, color: STATUS[status] }}>{pct(ts.accuracy)}</Txt>}
                    <Icon name="book-open" size={18} color={c.accentStrong} />
                  </Pressable>
                </React.Fragment>
              );
            })}
          </Card>
        </Section>
      )}

      {subject.exams > 0 && (
        <Card tone="surface" onPress={() => openWeb(`/app/subjects/${subject.id}`, c.bg)} style={{ marginTop: 20, flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Icon name="clock" size={20} color={c.accentStrong} />
          <Txt v="medium" style={{ flex: 1, fontSize: 15 }}>{s.examHint}</Txt>
          <Icon name="external-link" size={16} color={c.muted} />
        </Card>
      )}
    </Screen>
  );
}
