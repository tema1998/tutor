import React from "react";
import { View } from "react-native";
import { useApi } from "../hooks";
import { t } from "../i18n";
import { prettyMath } from "../math";
import { fonts, useTheme } from "../theme";
import { groupedTopics, type Subject } from "../types";
import { Button, Card, ErrorState, Icon, Loading, Message, Screen, Txt } from "../ui";

const s = t.subjects;

export default function TopicTheoryScreen({ route, navigation }: any) {
  const { subject: subjectId, topic: topicId } = route.params as { subject: string; topic: string };
  const { c } = useTheme();
  const subjects = useApi<Subject[]>("/subjects");
  if (subjects.error && !subjects.data) return <ErrorState onRetry={subjects.reload} />;
  if (!subjects.data) return <Loading />;

  const subject = subjects.data.find((item) => item.id === subjectId);
  const topic = subject?.topics.find((item) => item.id === topicId);
  if (!topic) return <ErrorState onRetry={subjects.reload} />;
  const rows = Array.isArray(topic.theory) ? topic.theory : [];
  const guide = Array.isArray(topic.guide) ? topic.guide : [];
  const orderedTopics = groupedTopics(subject!.topics);
  const next = orderedTopics[orderedTopics.findIndex((item) => item.id === topicId) + 1];

  return (
    <Screen onRefresh={subjects.reload}>
      <Card tone="surface" style={{ padding: 24, marginBottom: 18, borderLeftWidth: 4, borderLeftColor: c.accent }}>
        <Txt v="eyebrow" accent>{topic.chapter || subject?.name} / {s.theory}</Txt>
        <Txt v="h1" style={{ marginTop: 14 }}>{topic.title}</Txt>
        <Txt v="small" style={{ marginTop: 10 }}>{s.theoryLead}</Txt>
        <Txt v="eyebrow" style={{ marginTop: 20 }}>{s.theoryRules(rows.length)} · {s.topicTasks(topic.tasks)}</Txt>
      </Card>
      {guide.length > 0 && <>
        <Txt v="h2" style={{ fontSize: 25, marginVertical: 16 }}>{s.guideTitle}</Txt>
        {guide.map((block, i) => (
          <Card key={i} tone={i === 0 ? "surface" : "card"}
            style={{ marginBottom: 10, borderLeftWidth: 3, borderLeftColor: i === 2 ? c.ok : c.accent, padding: 20 }}>
            <Txt v="eyebrow" style={{ color: c.accentStrong }}>{String(i + 1).padStart(2, "0")}</Txt>
            <Txt v="title" style={{ fontSize: 18, marginTop: 8, marginBottom: 8 }}>{block.title}</Txt>
            <Txt v="body" style={{ lineHeight: 25 }}>{prettyMath(block.body)}</Txt>
          </Card>
        ))}
      </>}
      <Txt v="h2" style={{ fontSize: 25, marginTop: 26, marginBottom: 15 }}>{s.formulasTitle}</Txt>
      {rows.length ? rows.map((row, i) => (
        <Card key={i} style={{ marginBottom: 10, padding: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", padding: 18, gap: 14 }}>
            <Txt v="eyebrow" style={{ color: c.accentStrong, marginTop: 2 }}>{String(i + 1).padStart(2, "0")}</Txt>
            <View style={{ flex: 1 }}>
              <Txt v="title">{row.name}</Txt>
              <View style={{ backgroundColor: c.accentSoft, borderRadius: 8, padding: 12, marginTop: 12 }}>
                <Txt v="eyebrow" style={{ color: c.accentStrong, marginBottom: 4 }}>{s.theoryFormula}</Txt>
                <Txt v="medium" selectable style={{ fontFamily: fonts.medium, color: c.fg }}>{prettyMath(row.formula)}</Txt>
              </View>
              {!!row.note && <>
                <Txt v="eyebrow" style={{ marginTop: 12 }}>{s.theoryUse}</Txt>
                <Txt v="small" style={{ marginTop: 3, color: c.fg }}>{prettyMath(row.note)}</Txt>
              </>}
            </View>
          </View>
        </Card>
      )) : <Message icon="book-open" title={s.theoryEmpty} />}
      {topic.tasks > 0 && <Button title={s.theoryTrain} iconRight="play" style={{ marginTop: 18 }}
        onPress={() => navigation.navigate("Trainer", { subject: subjectId, topic: topicId, title: topic.title })} />}
      {next && <Card tone="surface" onPress={() => navigation.push("TopicTheory", { subject: subjectId, topic: next.id })}
        style={{ marginTop: 18, flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Txt v="eyebrow">{s.theoryNext}</Txt>
          <Txt v="medium" style={{ marginTop: 3 }}>{next.title}</Txt>
        </View>
        <Icon name="arrow-right" size={18} color={c.accentStrong} />
      </Card>}
    </Screen>
  );
}
