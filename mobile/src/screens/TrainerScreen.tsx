import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, ApiError } from "../api";
import { API_URL } from "../config";
import { openWeb } from "../hooks";
import { t } from "../i18n";
import { prettyMath } from "../math";
import { fonts, radius, useTheme } from "../theme";
import type { AnswerOut, ExplainOut, NextTask } from "../types";
import { assetUrl, showAnswer } from "../types";
import { Badge, Banner, Button, Card, ErrorState, Icon, Loading, Message, Row, tap, Txt } from "../ui";

const tr = t.trainer;

export default function TrainerScreen({ route, navigation }: any) {
  const { subject, topic } = route.params as { subject: string; topic?: string };
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<NextTask | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [short, setShort] = useState("");
  const [result, setResult] = useState<AnswerOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [explain, setExplain] = useState<ExplainOut | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [session, setSession] = useState({ done: 0, right: 0, streak: 0 });
  const scroll = useRef<ScrollView>(null);
  const enter = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(1)).current;

  const next = useCallback((exclude?: string) => {
    const q = `subject=${encodeURIComponent(subject)}${topic ? `&topic=${topic}` : ""}${exclude ? `&exclude=${exclude}` : ""}`;
    api<NextTask>(`/trainer/next?${q}`).then((n) => {
      setState(n); setPicked([]); setShort(""); setResult(null); setError(null); setExplain(null); setLoadError(false);
      scroll.current?.scrollTo({ y: 0, animated: false });
      enter.setValue(0);
      Animated.timing(enter, { toValue: 1, duration: 360, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    }).catch(() => setLoadError(true));
  }, [subject, topic, enter]);

  useEffect(() => { next(); }, [next]);

  const task = state?.task ?? null;
  const toggle = (i: string) => {
    if (!task || result) return;
    tap();
    if (task.kind === "single") setPicked([i]);
    else setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
  };

  const answer = async () => {
    if (!task) return;
    const ans = task.kind === "short" ? [short.trim()] : picked;
    if (!ans[0]) return;
    setBusy(true); setError(null);
    try {
      const r = await api<AnswerOut>("/trainer/answer", { body: { task_id: task.id, answer: ans } });
      setResult(r);
      setState((s) => (s ? { ...s, left: r.left } : s));
      setSession((s) => ({ done: s.done + 1, right: s.right + (r.correct ? 1 : 0), streak: r.correct ? s.streak + 1 : 0 }));
      Haptics.notificationAsync(r.correct ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error).catch(() => {});
      Animated.sequence([
        Animated.timing(pop, { toValue: 1.25, duration: 140, useNativeDriver: true }),
        Animated.spring(pop, { toValue: 1, useNativeDriver: true, bounciness: 12 }),
      ]).start();
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 250);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t.common.noConnection);
    } finally {
      setBusy(false);
    }
  };

  const askAi = async () => {
    if (!task) return;
    setExplaining(true); setError(null);
    try {
      setExplain(await api<ExplainOut>(`/tasks/${task.id}/explain`, { body: { question: "" } }));
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 250);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t.common.noConnection);
    } finally {
      setExplaining(false);
    }
  };

  if (loadError && !state) return <ErrorState onRetry={() => next()} />;
  if (!state) return <Loading />;

  const canCheck = task ? (task.kind === "short" ? !!short.trim() : picked.length > 0) : false;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Row style={{ paddingHorizontal: 20, paddingVertical: 10, justifyContent: "space-between", borderBottomWidth: 1, borderColor: c.line }}>
        <Txt v="small" style={{ fontFamily: fonts.medium }}>{tr.session(session.done, session.right)}</Txt>
        <Row gap={8}>
          {session.streak > 1 && (
            <Animated.View style={{ transform: [{ scale: pop }] }}>
              <Badge icon="zap" label={String(session.streak)} />
            </Animated.View>
          )}
          <Badge icon="layers" label={`${tr.left(state.left)} ${tr.leftLabel}`} color={c.muted} bg={c.surface} />
        </Row>
      </Row>

      {!task ? (
        <View style={{ flex: 1, justifyContent: "center", padding: 24 }}>
          {state.left === 0 ? (
            <>
              <Message icon="moon" title={tr.limitTitle} text={tr.limitText} />
              <Button title={t.home.upgrade} iconRight="arrow-up-right" onPress={() => openWeb("/app/billing", c.bg)} />
            </>
          ) : (
            <Message icon="award" title={tr.doneTitle} text={tr.doneText} />
          )}
          <Button title={tr.back} variant="ghost" icon="arrow-left" onPress={() => navigation.goBack()} style={{ marginTop: 8 }} />
        </View>
      ) : (
        <>
          <ScrollView ref={scroll} contentContainerStyle={{ padding: 20, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
            <Animated.View style={{ opacity: enter, transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }] }}>
              <Txt v="eyebrow" numberOfLines={1}>{`${task.topic.toUpperCase()} · ${tr.part(task.part)} · ${tr.points(task.points)}`}</Txt>
              <Text selectable style={{ fontFamily: fonts.display, fontSize: 22, lineHeight: 30, letterSpacing: -0.6, color: c.fg, marginTop: 14 }}>
                {prettyMath(task.text)}
              </Text>
              {!!task.image_url && (
                <Image source={{ uri: assetUrl(task.image_url, API_URL) }} resizeMode="contain"
                  style={{ width: "100%", height: 200, marginTop: 14, borderRadius: radius.md, backgroundColor: c.card }} />
              )}
              <Txt v="small" style={{ marginTop: 18, marginBottom: 10 }}>{tr[task.kind]}</Txt>

              {task.kind === "short" ? (
                <TextInput
                  value={short} onChangeText={setShort} editable={!result} placeholder={tr.placeholder} placeholderTextColor={c.muted}
                  selectionColor={c.accent} cursorColor={c.accent} autoCorrect={false} returnKeyType="done" onSubmitEditing={canCheck ? answer : undefined}
                  accessibilityLabel={tr.placeholder}
                  style={{
                    fontFamily: fonts.display, fontSize: 22, color: c.fg, backgroundColor: c.card, borderWidth: 1.5, borderRadius: radius.md,
                    paddingHorizontal: 18, paddingVertical: 14,
                    borderColor: result ? (result.correct ? c.ok : c.danger) : short ? c.accent : c.line,
                  }}
                />
              ) : (
                <View style={{ gap: 10 }}>
                  {task.options.map((o, i) => {
                    const k = String(i);
                    const on = picked.includes(k);
                    const good = !!result && result.correct_answer.includes(k);
                    const bad = !!result && on && !good;
                    const tone = good ? c.ok : bad ? c.danger : on ? c.accent : c.line;
                    return (
                      <Pressable key={i} onPress={() => toggle(k)} disabled={!!result}
                        accessibilityRole={task.kind === "single" ? "radio" : "checkbox"} accessibilityState={{ checked: on }}
                        style={({ pressed }) => ({
                          flexDirection: "row", alignItems: "center", gap: 14, padding: 14, borderRadius: radius.md, borderWidth: 1.5,
                          borderColor: tone, backgroundColor: good ? c.okSoft : bad ? c.dangerSoft : on ? c.accentSoft : c.card,
                          transform: [{ scale: pressed ? 0.985 : 1 }], opacity: result && !good && !on ? 0.6 : 1,
                        })}>
                        <View style={{
                          width: 30, height: 30, borderRadius: task.kind === "single" ? 15 : 8, alignItems: "center", justifyContent: "center",
                          backgroundColor: good || bad || on ? tone : c.surface,
                        }}>
                          {good ? <Icon name="check" size={16} color={c.bg} /> : bad ? <Icon name="x" size={16} color={c.bg} /> : (
                            <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: on ? c.onAccent : c.muted }}>{i + 1}</Text>
                          )}
                        </View>
                        <Text style={{ flex: 1, fontFamily: on || good ? fonts.medium : fonts.body, fontSize: 16, lineHeight: 22, color: c.fg }}>
                          {prettyMath(o)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}

              <Banner text={error} />

              {result && (
                <Card style={{ marginTop: 16, borderColor: result.correct ? c.ok : c.danger, backgroundColor: result.correct ? c.okSoft : c.dangerSoft }}>
                  <Row>
                    <Animated.View style={{ transform: [{ scale: pop }] }}>
                      <Icon name={result.correct ? "check-circle" : "x-circle"} size={24} color={result.correct ? c.ok : c.danger} />
                    </Animated.View>
                    <Txt v="h3" style={{ color: result.correct ? c.ok : c.danger }}>{result.correct ? tr.correct : tr.wrong}</Txt>
                  </Row>
                  {!result.correct && (
                    <Txt v="body" style={{ marginTop: 10 }}>
                      <Text style={{ fontFamily: fonts.semibold }}>{tr.correctAnswer}: </Text>{prettyMath(showAnswer(task, result.correct_answer))}
                    </Txt>
                  )}
                  {!!result.solution && (
                    <>
                      <Txt v="eyebrow" style={{ marginTop: 14 }}>{tr.solution.toUpperCase()}</Txt>
                      <Txt v="body" selectable style={{ marginTop: 6 }}>{prettyMath(result.solution)}</Txt>
                    </>
                  )}
                </Card>
              )}

              {explain && (
                <Card style={{ marginTop: 12 }}>
                  <Row gap={8}><Icon name="cpu" size={16} color={c.accentStrong} /><Txt v="eyebrow" accent>{tr.explain.toUpperCase()}</Txt></Row>
                  <Txt v="body" selectable style={{ marginTop: 10 }}>{prettyMath(explain.text)}</Txt>
                  {explain.demo && <Txt v="small" style={{ marginTop: 10 }}>{tr.explainDemo}</Txt>}
                  {explain.left != null && <Txt v="small" style={{ marginTop: 6 }}>{tr.explainLeft(explain.left)}</Txt>}
                </Card>
              )}
            </Animated.View>
          </ScrollView>

          <View style={{ padding: 16, paddingBottom: insets.bottom + 16, borderTopWidth: 1, borderColor: c.line, backgroundColor: c.bg, gap: 10 }}>
            {result ? (
              <Row>
                {!explain && <Button title={tr.explain} icon="cpu" variant="secondary" small loading={explaining} onPress={askAi} style={{ flex: 1 }} />}
                <Button title={tr.next} iconRight="arrow-right" small onPress={() => next(task.id)} style={{ flex: 1 }} />
              </Row>
            ) : (
              <Button title={tr.check} onPress={answer} loading={busy} disabled={!canCheck} />
            )}
          </View>
        </>
      )}
    </KeyboardAvoidingView>
  );
}
