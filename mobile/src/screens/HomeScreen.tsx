import React from "react";
import { Pressable, View } from "react-native";
import { useAuth } from "../auth";
import { openWeb, useApi } from "../hooks";
import { t } from "../i18n";
import { fonts, useTheme } from "../theme";
import type { Child, Limits, Stats, Subject } from "../types";
import { pct } from "../types";
import {
  Avatar, Badge, Button, Card, ErrorState, FadeIn, Icon, Loading, Message, Orbit, ProgressBar, QuoteCard, Row, Screen, Section,
  StatTile, subjectIcon, tap, Txt,
} from "../ui";

const h = t.home;

export default function HomeScreen({ navigation }: any) {
  const { user } = useAuth();
  return user?.role === "parent" ? <ParentHome navigation={navigation} /> : <StudentHome navigation={navigation} />;
}

function Header({ navigation }: { navigation: any }) {
  const { user } = useAuth();
  return (
    <Pressable onPress={() => { tap(); navigation.navigate("Profile"); }} accessibilityRole="button" accessibilityLabel={t.tabs.profile}>
      <Avatar name={user?.full_name || user?.email || "S"} uri={user?.avatar_url} size={44} />
    </Pressable>
  );
}

const firstName = (full: string) => full.trim().split(/\s+/)[0] ?? "";

function StudentHome({ navigation }: { navigation: any }) {
  const { user } = useAuth();
  const { c } = useTheme();
  const stats = useApi<Stats>("/stats");
  const limits = useApi<Limits>("/me/limits");
  const subjects = useApi<Subject[]>("/subjects");

  if (stats.error && subjects.error) return <ErrorState onRetry={() => { stats.reload(); subjects.reload(); }} />;
  if (!subjects.data) return <Loading />;

  const s = stats.data;
  const bySubject = Object.fromEntries((s?.subjects ?? []).map((x) => [x.id, x]));
  const weak = (s?.subjects ?? [])
    .flatMap((x) => x.topics.filter((tp) => tp.status === "weak").map((tp) => ({ ...tp, subject: x })))
    .sort((a, b) => (a.accuracy ?? 0) - (b.accuracy ?? 0)).slice(0, 4);
  const forecasts = (s?.subjects ?? []).map((x) => x.forecast).filter((f): f is number => f != null);
  const q = limits.data?.daily_tasks;
  const firstSubject = subjects.data.find((x) => x.tasks > 0);
  const focus = weak[0];

  const startDaily = () => {
    if (focus) navigation.navigate("Trainer", { subject: focus.subject.id, topic: focus.id, title: focus.title });
    else if (firstSubject) navigation.navigate("Trainer", { subject: firstSubject.id, title: firstSubject.name });
  };

  return (
    <Screen
      eyebrow={t.common.today(new Date()).toUpperCase()} title={h.hello(firstName(user?.full_name ?? ""))} lead={h.lead}
      right={<Header navigation={navigation} />}
      onRefresh={() => Promise.all([stats.reload(), limits.reload(), subjects.reload()])}
    >
      <FadeIn delay={60}>
        <Card tone="surface" style={{ padding: 22, minHeight: 200 }}>
          <Orbit size={210} style={{ position: "absolute", right: -70, top: -40, opacity: 0.9 }} />
          <Txt v="eyebrow">{h.dailyEyebrow}</Txt>
          <Txt v="h2" style={{ marginTop: 14, maxWidth: "68%" }}>{focus ? h.dailyWeak(focus.title) : h.dailyAny}</Txt>
          <Txt v="small" style={{ marginTop: 8, marginBottom: 18 }}>{h.dailyLeft(q?.left ?? null)}</Txt>
          <Button title={h.start} iconRight="arrow-right" onPress={startDaily} disabled={!firstSubject || q?.left === 0} />
        </Card>
      </FadeIn>

      <FadeIn delay={120} style={{ marginTop: 12, gap: 10 }}>
        <Row>
          <StatTile icon="zap" label={h.streak} value={s ? h.streakValue(s.streak) : "—"} />
          <StatTile icon="check-circle" label={h.today} value={s?.today ?? "—"} />
        </Row>
        <Row>
          <StatTile icon="target" label={h.accuracy} value={pct(s?.accuracy)} />
          <StatTile icon="trending-up" label={h.forecast} value={forecasts.length ? Math.max(...forecasts) : "—"} />
        </Row>
      </FadeIn>

      {q && q.limit != null && (
        <FadeIn delay={160}>
          <Card style={{ marginTop: 12 }}>
            <Row style={{ justifyContent: "space-between", marginBottom: 10 }}>
              <Txt v="medium" style={{ fontSize: 15 }}>{h.freeLeft(q.left ?? 0, q.limit)}</Txt>
              <Txt v="small" accent style={{ fontFamily: fonts.medium }} onPress={() => openWeb("/app/billing", c.bg)}>{h.upgrade}</Txt>
            </Row>
            <ProgressBar value={q.used / q.limit} />
          </Card>
        </FadeIn>
      )}

      {weak.length > 0 && (
        <Section title={h.weak}>
          <Card style={{ paddingVertical: 4 }}>
            {weak.map((w, i) => (
              <Pressable key={w.id} onPress={() => { tap(); navigation.navigate("Trainer", { subject: w.subject.id, topic: w.id, title: w.title }); }}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, borderTopWidth: i ? 1 : 0, borderColor: c.line, opacity: pressed ? 0.6 : 1 })}>
                <View style={{ flex: 1 }}>
                  <Txt v="medium" numberOfLines={1}>{w.title}</Txt>
                  <Txt v="small">{w.subject.name}</Txt>
                </View>
                <Badge label={pct(w.accuracy)} color={c.danger} bg={c.dangerSoft} />
                <Icon name="chevron-right" size={18} color={c.muted} />
              </Pressable>
            ))}
          </Card>
        </Section>
      )}

      <Section title={h.subjects} action={h.all} onAction={() => navigation.navigate("Subjects")}>
        <View style={{ gap: 10 }}>
          {subjects.data.map((x, i) => {
            const st = bySubject[x.id];
            return (
              <FadeIn key={x.id} delay={i * 50}>
                <Card onPress={() => navigation.navigate("Subject", { id: x.id, title: x.name })} style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                  <View style={{ width: 46, height: 46, borderRadius: 12, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" }}>
                    <Icon name={subjectIcon(x.id)} size={22} color={c.accentStrong} />
                  </View>
                  <View style={{ flex: 1, gap: 6 }}>
                    <Row style={{ justifyContent: "space-between" }}>
                      <Txt v="h3" style={{ fontSize: 18 }}>{x.name}</Txt>
                      <Txt v="small" style={{ fontFamily: fonts.medium }}>{pct(st?.accuracy)}</Txt>
                    </Row>
                    <ProgressBar value={st?.accuracy ?? 0} height={4} />
                  </View>
                </Card>
              </FadeIn>
            );
          })}
          {!subjects.data.length && <Message title={t.subjects.empty} />}
        </View>
      </Section>

      <View style={{ marginTop: 28 }}><QuoteCard /></View>
    </Screen>
  );
}

function ParentHome({ navigation }: { navigation: any }) {
  const { user } = useAuth();
  const { c } = useTheme();
  const kids = useApi<Child[]>("/family/children");
  const p = t.parent;

  if (kids.error && !kids.data) return <ErrorState onRetry={kids.reload} />;
  if (!kids.data) return <Loading />;

  return (
    <Screen
      eyebrow={t.common.today(new Date()).toUpperCase()} title={h.hello(firstName(user?.full_name ?? ""))} lead={p.lead}
      right={<Header navigation={navigation} />} onRefresh={kids.reload}
    >
      <Section title={p.children} style={{ marginTop: 4 }}>
        <View style={{ gap: 10 }}>
          {kids.data.map((k, i) => (
            <FadeIn key={k.id} delay={i * 60}>
              <Card onPress={() => navigation.navigate("ChildStats", { student: k.id, title: k.full_name })}>
                <Row gap={14}>
                  <Avatar name={k.full_name} size={46} />
                  <View style={{ flex: 1 }}>
                    <Txt v="title" numberOfLines={1}>{k.full_name}</Txt>
                    <Txt v="small">{p.week(k.week)}</Txt>
                  </View>
                  <View style={{ alignItems: "flex-end", gap: 6 }}>
                    <Txt v="h3">{pct(k.accuracy)}</Txt>
                    <Badge label={p.plan(k.plan.name)} />
                  </View>
                </Row>
              </Card>
            </FadeIn>
          ))}
          {!kids.data.length && <Card><Message icon="users" title={p.children} text={p.empty} /></Card>}
        </View>
      </Section>
      <Button title={p.add} icon="user-plus" variant="secondary" onPress={() => openWeb("/app/family", c.bg)} style={{ marginTop: 14 }} />
      <View style={{ marginTop: 28 }}><QuoteCard /></View>
    </Screen>
  );
}
