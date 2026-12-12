export type Topic = { id: string; title: string; tasks: number };
export type Subject = { id: string; name: string; exam_minutes: number; tasks: number; exams: number; topics: Topic[] };
export type Task = {
  id: string; subject_id: string; topic_id: string | null; topic: string; part: string; kind: "single" | "multiple" | "short";
  text: string; image_url: string; options: string[]; points: number; difficulty: number;
};
export type Quota = { limit: number | null; used: number; left: number | null };
export type Plan = { id: string; name: string; price: number; currency: string; features: string[]; limits: Record<string, number> };
export type Limits = { plan: Plan; daily_tasks: Quota; weekly_exams: Quota; daily_ai: Quota };
export type NextTask = { task: Task | null; left: number | null };
export type AnswerOut = { correct: boolean; correct_answer: string[]; solution: string; left: number | null };
export type ExplainOut = { text: string; left: number | null; demo: boolean };
export type TopicStats = { id: string; title: string; total: number; correct: number; accuracy: number | null; status: "new" | "weak" | "medium" | "strong" };
export type SubjectStats = {
  id: string; name: string; total: number; correct: number; accuracy: number | null; forecast: number | null;
  exams: { id: string; date: string; score: number }[]; topics: TopicStats[];
};
export type Stats = {
  student: string; streak: number; today: number; week: number; total: number; accuracy: number | null;
  activity: { date: string; count: number; correct: number }[]; subjects: SubjectStats[];
};

export const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v * 100)}%`);
export const showAnswer = (task: Pick<Task, "options" | "kind">, answer: string[]) =>
  task.kind === "short" ? answer.join(" / ") : answer.map((a) => `${Number(a) + 1}) ${task.options[Number(a)] ?? ""}`).join("; ");
