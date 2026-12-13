import React from "react";
import { View } from "react-native";
import { useApi } from "../hooks";
import { t } from "../i18n";
import { fonts, useTheme } from "../theme";
import type { Stats, Subject } from "../types";
import { pct } from "../types";
import { Badge, Button, Card, ErrorState, FadeIn, Icon, Loading, Message, ProgressBar, Row, Screen, subjectIcon, Txt } from "../ui";

const s = t.subjects;

export default function SubjectsScreen({ navigation }: any) {
  const { c } = useTheme();
  const subjects = useApi<Subject[]>("/subjects");
  const stats = useApi<Stats>("/stats");

  if (subjects.error && !subjects.data) return <ErrorState onRetry={subjects.reload} />;
  if (!subjects.data) return <Loading />;
  const bySubject = Object.fromEntries((stats.data?.subjects ?? []).map((x) => [x.id, x]));

  return (
    <Screen eyebrow={s.eyebrow} title={s.title} lead={s.lead} onRefresh={() => Promise.all([subjects.reload(), stats.reload()])}>
      <View style={{ gap: 14 }}>
        {subjects.data.map((x, i) => {
          const st = bySubject[x.id];
          return (
            <FadeIn key={x.id} delay={i * 70}>
              <Card onPress={() => navigation.navigate("Subject", { id: x.id, title: x.name })} style={{ padding: 20 }}>
                <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
                  <View style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
                    <Icon name={subjectIcon(x.id)} size={24} color={c.accentStrong} />
                  </View>
                  {st?.forecast != null ? <Badge icon="trending-up" label={t.stats.forecast(st.forecast)} /> : <Icon name="arrow-up-right" size={20} color={c.muted} />}
                </Row>
                <Txt v="h2" style={{ marginTop: 16 }}>{x.name}</Txt>
                <Txt v="small" style={{ marginTop: 4 }}>{s.meta(x.tasks, x.exams)}</Txt>
                <Row style={{ marginTop: 16 }}>
                  <ProgressBar value={st?.accuracy ?? 0} style={{ flex: 1 }} />
                  <Txt v="small" style={{ fontFamily: fonts.medium, minWidth: 38, textAlign: "right" }}>{pct(st?.accuracy)}</Txt>
                </Row>
                <Button title={t.home.start} small iconRight="play" disabled={!x.tasks} style={{ marginTop: 16 }}
                  onPress={() => navigation.navigate("Trainer", { subject: x.id, title: x.name })} />
              </Card>
            </FadeIn>
          );
        })}
        {!subjects.data.length && <Message title={s.empty} />}
      </View>
    </Screen>
  );
}
