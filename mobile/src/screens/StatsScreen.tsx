import React from "react";
import { View } from "react-native";
import { useApi } from "../hooks";
import { t } from "../i18n";
import { fonts, useTheme } from "../theme";
import type { Stats } from "../types";
import { pct } from "../types";
import { Card, ErrorState, FadeIn, Icon, Loading, Message, ProgressBar, Row, Screen, Section, StatTile, subjectIcon, Txt } from "../ui";

const s = t.stats;
const DAYS = 14;

export default function StatsScreen({ route }: any) {
  const student: string | undefined = route.params?.student;
  const { c } = useTheme();
  const stats = useApi<Stats>(student ? `/stats?student_id=${student}` : "/stats");
  const STATUS = { new: c.muted, weak: c.danger, medium: c.warn, strong: c.ok };

  if (stats.error && !stats.data) return <ErrorState onRetry={stats.reload} />;
  if (!stats.data) return <Loading />;
  const d = stats.data;

  // last 14 days, oldest first, missing days filled with zeros
  const byDate = Object.fromEntries(d.activity.map((a) => [a.date, a]));
  const days = Array.from({ length: DAYS }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - (DAYS - 1 - i));
    const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    return { day, count: byDate[key]?.count ?? 0, correct: byDate[key]?.correct ?? 0 };
  });
  const max = Math.max(1, ...days.map((x) => x.count));

  return (
    <Screen
      topInset={!student} eyebrow={student ? undefined : s.eyebrow} title={student ? undefined : s.title} lead={student ? undefined : s.lead}
      onRefresh={stats.reload}
    >
      <FadeIn style={{ gap: 10 }}>
        <Row>
          <StatTile icon="zap" label={s.streak} value={d.streak} />
          <StatTile icon="check-circle" label={s.today} value={d.today} />
        </Row>
        <Row>
          <StatTile icon="target" label={s.accuracy} value={pct(d.accuracy)} />
          <StatTile icon="calendar" label={s.week} value={d.week} />
        </Row>
      </FadeIn>

      <FadeIn delay={80}>
        <Card style={{ marginTop: 12 }}>
          <Row style={{ justifyContent: "space-between" }}>
            <Txt v="title">{s.activity}</Txt>
            <Txt v="small">{s.total(d.total)}</Txt>
          </Row>
          <View style={{ flexDirection: "row", alignItems: "flex-end", height: 120, gap: 5, marginTop: 18 }} accessible accessibilityLabel={s.activity}>
            {days.map((x, i) => {
              const h = (x.count / max) * 100;
              const ok = x.count ? (x.correct / x.count) * h : 0;
              return (
                <View key={i} style={{ flex: 1, height: "100%", justifyContent: "flex-end" }}>
                  <View style={{ height: Math.max(h, 3), borderRadius: 4, backgroundColor: x.count ? c.cardStrong : c.line, overflow: "hidden", justifyContent: "flex-end" }}>
                    <View style={{ height: `${h ? (ok / h) * 100 : 0}%`, backgroundColor: i === DAYS - 1 ? c.accent : c.accentStrong, opacity: i === DAYS - 1 ? 1 : 0.75 }} />
                  </View>
                </View>
              );
            })}
          </View>
          <Row gap={5} style={{ marginTop: 8 }}>
            {days.map((x, i) => (
              <Txt key={i} v="eyebrow" style={{ fontSize: 11, letterSpacing: 0, flex: 1, textAlign: "center", color: i === DAYS - 1 ? c.accentStrong : c.muted }}>
                {t.common.weekdayShort(x.day)}
              </Txt>
            ))}
          </Row>
        </Card>
      </FadeIn>

      {d.total === 0 && <Message icon="bar-chart-2" title={s.title} text={s.noAnswers} />}

      {d.subjects.filter((x) => x.total > 0).map((x, i) => (
        <Section key={x.id} title={x.name}>
          <FadeIn delay={i * 60}>
            <Card>
              <Row gap={14}>
                <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
                  <Icon name={subjectIcon(x.id)} size={20} color={c.accentStrong} />
                </View>
                <View style={{ flex: 1 }}>
                  <Txt v="big">{pct(x.accuracy)}</Txt>
                  <Txt v="small">{s.answers(x.total)}{x.forecast != null ? ` · ${s.forecast(x.forecast)}` : ""}</Txt>
                </View>
              </Row>
              <View style={{ marginTop: 10 }}>
                {x.topics.filter((tp) => tp.total > 0).map((tp) => (
                  <View key={tp.id} style={{ paddingVertical: 10, borderTopWidth: 1, borderColor: c.line, gap: 8 }}>
                    <Row style={{ justifyContent: "space-between" }}>
                      <Txt v="medium" numberOfLines={1} style={{ flex: 1, fontSize: 15 }}>{tp.title}</Txt>
                      <Txt v="small" style={{ fontFamily: fonts.medium, color: STATUS[tp.status] }}>{s.status[tp.status]} · {pct(tp.accuracy)}</Txt>
                    </Row>
                    <ProgressBar value={tp.accuracy ?? 0} height={4} color={STATUS[tp.status]} />
                  </View>
                ))}
              </View>
            </Card>
          </FadeIn>
        </Section>
      ))}
    </Screen>
  );
}
