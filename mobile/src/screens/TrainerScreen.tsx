import React, { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api } from "../api";
import { colors } from "../theme";
import type { AnswerOut, NextTask, Task } from "../types";
import { showAnswer } from "../types";
import { Button, ErrorText, Loading, Muted, Screen } from "../ui";

export default function TrainerScreen({ route }: any) {
  const { subject, topic } = route.params as { subject: string; topic?: string };
  const [state, setState] = useState<NextTask | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [short, setShort] = useState("");
  const [result, setResult] = useState<AnswerOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streak, setStreak] = useState(0);
  const scale = useRef(new Animated.Value(1)).current;

  const next = useCallback((exclude?: string) => {
    const q = `subject=${encodeURIComponent(subject)}${topic ? `&topic=${topic}` : ""}${exclude ? `&exclude=${exclude}` : ""}`;
    api<NextTask>(`/trainer/next?${q}`).then((n) => {
      setState(n); setPicked([]); setShort(""); setResult(null); setError(null);
    }).catch((e) => setError(e.message));
  }, [subject, topic]);

  useEffect(() => { next(); }, [next]);

  const task = state?.task ?? null;
  const toggle = (i: string) => {
    if (!task || result) return;
    if (task.kind === "single") setPicked([i]);
    else setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
  };

  const answer = async () => {
    if (!task) return;
    const ans = task.kind === "short" ? [short.trim()] : picked;
    if (!ans[0]) return;
    try {
      const r = await api<AnswerOut>("/trainer/answer", { body: { task_id: task.id, answer: ans } });
      setResult(r);
      setStreak((s) => (r.correct ? s + 1 : 0));
      Animated.sequence([
        Animated.timing(scale, { toValue: 1.15, duration: 120, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1, duration: 120, useNativeDriver: true }),
      ]).start();
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (error && !state) return <Screen><View style={{ padding: 24 }}><ErrorText text={error} /></View></Screen>;
  if (!state) return <Loading />;

  return (
    <Screen>
      <View style={st.topbar}>
        {streak > 1 && <Animated.Text style={[st.streak, { transform: [{ scale }] }]}>🔥 {streak}</Animated.Text>}
        <Muted>{state.left == null ? "без лимита" : `осталось сегодня: ${state.left}`}</Muted>
      </View>
      {!task ? (
        <View style={{ padding: 24 }}>
          <Text style={st.empty}>{state.left === 0 ? "Дневной лимит исчерпан — возвращайся завтра!" : "Задания закончились 🎉"}</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <Muted>{task.topic} · часть {task.part} · {task.points} б.</Muted>
          <Text style={st.text}>{task.text}</Text>
          {task.kind === "short" ? (
            <TextInput
              style={st.input} value={short} onChangeText={setShort} editable={!result}
              placeholder="Ответ" placeholderTextColor={colors.muted}
            />
          ) : (
            task.options.map((o, i) => {
              const on = picked.includes(String(i));
              const good = result?.correct_answer.includes(String(i));
              const badPick = result && on && !good;
              return (
                <Pressable key={i} onPress={() => toggle(String(i))}
                  style={[st.opt, on && st.optOn, good != null && good && st.optGood, badPick && st.optBad]}>
                  <Text style={[st.optText, (on || good) && { fontWeight: "600" }]}>{o}</Text>
                </Pressable>
              );
            })
          )}
          <ErrorText text={error} />
          {result ? (
            <View style={[st.result, { backgroundColor: result.correct ? colors.okSoft : colors.badSoft }]}>
              <Text style={[st.resultTitle, { color: result.correct ? colors.ok : colors.bad }]}>
                {result.correct ? "Верно! 🎉" : "Неверно"}
              </Text>
              {!result.correct && <Text style={st.answer}>Правильный ответ: {showAnswer(task, result.correct_answer)}</Text>}
              {!!result.solution && <Text style={st.solution}>{result.solution}</Text>}
            </View>
          ) : (
            <Button title="Ответить" disabled={task.kind === "short" ? !short.trim() : !picked.length} onPress={answer} />
          )}
          {result && <Button title="Следующее задание" onPress={() => next(task.id)} />}
        </ScrollView>
      )}
    </Screen>
  );
}

const st = StyleSheet.create({
  topbar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 16, paddingTop: 8 },
  streak: { fontSize: 18, fontWeight: "700", color: colors.accent },
  empty: { fontSize: 18, textAlign: "center", marginTop: 40, color: colors.text },
  text: { fontSize: 17, color: colors.text, marginVertical: 14, lineHeight: 24 },
  input: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 14, fontSize: 16, color: colors.text },
  opt: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.border, borderRadius: 12, padding: 14, marginBottom: 8 },
  optOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  optGood: { borderColor: colors.ok, backgroundColor: colors.okSoft },
  optBad: { borderColor: colors.bad, backgroundColor: colors.badSoft },
  optText: { fontSize: 15, color: colors.text },
  result: { borderRadius: 12, padding: 14, marginTop: 8 },
  resultTitle: { fontSize: 17, fontWeight: "700", marginBottom: 4 },
  answer: { color: colors.text, marginTop: 4 },
  solution: { color: colors.text, marginTop: 8, lineHeight: 20 },
});
