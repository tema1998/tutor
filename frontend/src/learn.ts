import { useEffect, useState } from "react";
import { api } from "./api";
import type { Plan } from "./components/Plans";

export type TheoryRow = { name: string; formula: string; note: string };
export type TheoryBlock = { title: string; body: string };
export type Topic = { id: string; title: string; tasks: number; chapter: string; theory: TheoryRow[]; guide: TheoryBlock[] };
export function groupedTopics(topics: Topic[]): Topic[] {
  const chapters = [...new Set(topics.map((topic) => topic.chapter || ""))];
  return chapters.flatMap((chapter) => topics.filter((topic) => topic.chapter === chapter));
}
export type Subject = { id: string; name: string; exam_minutes: number; tasks: number; exams: number; topics: Topic[] };
export type Task = {
  id: string; subject_id: string; topic_id: string | null; topic: string; part: string; kind: "single" | "multiple" | "short";
  text: string; image_url: string; options: string[]; points: number; difficulty: number;
};
export type AnswerResult = { correct: boolean; correct_answer: string[]; solution: string; left: number | null; mistake: "added" | "progress" | "resolved" | null };
export type Mistake = {
  id: string; task: Task; status: "open" | "resolved"; wrong_count: number; correct_streak: number; need: number; error_note: string;
  skills: string[]; last_wrong_at: string; next_review_at: string; resolved_at: string | null;
};
export type MistakeSummary = { open: number; due: number; resolved: number };
export type Mistakes = { summary: MistakeSummary; skills: { skill: string; open: number }[]; items: Mistake[] };
export type ReviewNext = { task: Task | null; mistake: Mistake | null; kind: "" | "analog" | "original"; can_generate: boolean; left: number | null };
export type Quota = { limit: number | null; used: number; left: number | null };
export type Limits = { plan: Plan; daily_tasks: Quota; weekly_exams: Quota; daily_ai: Quota };
export type TopicStats = { id: string; title: string; total: number; correct: number; accuracy: number | null; status: "new" | "weak" | "medium" | "strong" };
export type SubjectStats = {
  id: string; name: string; total: number; correct: number; accuracy: number | null; forecast: number | null;
  exams: { id: string; date: string; score: number }[]; topics: TopicStats[];
};
export type Stats = {
  student: string; streak: number; today: number; week: number; total: number; accuracy: number | null;
  activity: { date: string; count: number; correct: number }[]; subjects: SubjectStats[];
};
export type Variant = {
  id: string; subject_id: string; title: string; description: string; minutes: number; tasks: number; attempts: number;
  best_score: number | null; active_session_id: string | null;
};
export type Review = { correct: boolean; correct_answer: string[]; solution: string };
export type ExamSession = {
  id: string; variant_id: string | null; subject_id: string; title: string; started_at: string; deadline: string;
  finished_at: string | null; server_time: string; tasks: Task[]; answers: Record<string, string[]>;
  result: { score: number; points: number; max_points: number; correct: number; total: number; review: Record<string, Review> } | null;
};
export type ExamHistory = { id: string; subject_id: string; title: string; started_at: string; finished_at: string | null; score: number | null; correct: number; total: number };

export const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v * 100)}%`);

/** Human form of a stored answer: "2) текст" for options, the value for short answers. */
export const showAnswer = (task: Pick<Task, "options" | "kind">, answer: string[]) =>
  task.kind === "short" ? answer.join(" / ") : answer.map((a) => `${Number(a) + 1}) ${task.options[Number(a)] ?? ""}`).join("; ");

export function useSubjects() {
  const [subjects, setSubjects] = useState<Subject[] | null>(null);
  useEffect(() => {
    api<Subject[]>("/subjects")
      .then((items) => setSubjects(items.map((subject) => ({
        ...subject,
        topics: subject.topics.map((topic) => ({
          ...topic, chapter: topic.chapter || "", theory: Array.isArray(topic.theory) ? topic.theory : [],
          guide: Array.isArray(topic.guide) ? topic.guide : [],
        })),
      }))))
      .catch(() => setSubjects([]));
  }, []);
  return subjects;
}
