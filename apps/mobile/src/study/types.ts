import type { CardPresentation } from "../cards/types";
import { isPresentation } from "../cards/validate";
export type Grade = 1 | 3 | 4;
export type GradeOption = {
  rating: Grade;
  label: "again" | "good" | "easy";
  interval_label: string;
  interval_seconds?: number;
};
export type StudyCard = {
  id: string;
  version: number;
  note_id: string;
  note_version: number;
  state: "new" | "learning" | "review" | "relearning";
  template_key: CardPresentation["template_key"];
  presentation: CardPresentation;
  grade_options: GradeOption[];
};
export type StudyQueue = {
  undo_review_id?: string;
  review_continuation?: boolean;
  card: StudyCard | null;
  server_time: string;
  study_date: string;
  study_time_zone: string;
  counters: { new: number; learn: number; due: number };
  empty_reason:
    | null
    | "finished"
    | "daily_limit"
    | "no_due"
    | "learning_wait"
    | "siblings_buried";
  next_due_at: string | null;
};
export type StudyScope = { deck_id: string; include_children: boolean };
export function studyPath(scope: StudyScope) {
  if (!/^[1-9]\d*$/.test(scope.deck_id)) throw Error("Invalid scope");
  return `/study/next?deck_id=${scope.deck_id}&include_children=${scope.include_children}`;
}
export function isQueue(value: unknown): value is StudyQueue {
  const q = value as StudyQueue;
  if (
    !q ||
    typeof q !== "object" ||
    (q.undo_review_id !== undefined && !/^[0-9a-f-]{36}$/.test(q.undo_review_id)) ||
    !Number.isFinite(Date.parse(q.server_time)) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(q.study_date) ||
    typeof q.study_time_zone !== "string" ||
    !q.counters ||
    !["new", "learn", "due"].every(
      (k) =>
        Number.isSafeInteger(q.counters[k as keyof typeof q.counters]) &&
        q.counters[k as keyof typeof q.counters] >= 0,
    ) ||
    (q.next_due_at !== null && !Number.isFinite(Date.parse(q.next_due_at)))
  )
    return false;
  if (q.card === null)
    return [
      "finished",
      "daily_limit",
      "no_due",
      "learning_wait",
      "siblings_buried",
    ].includes(q.empty_reason || "");
  const c = q.card;
  return (
    q.empty_reason === null &&
    /^\d+$/.test(c.id) &&
    /^\d+$/.test(c.note_id) &&
    Number.isSafeInteger(c.version) &&
    c.version > 0 &&
    Number.isSafeInteger(c.note_version) &&
    c.note_version > 0 &&
    ["new", "learning", "review", "relearning"].includes(c.state) &&
    isPresentation(c.presentation) &&
    c.presentation.card_id === c.id &&
    c.presentation.card_version === c.version &&
    c.presentation.note_version === c.note_version &&
    c.presentation.template_key === c.template_key &&
    Array.isArray(c.grade_options) &&
    c.grade_options.length === 3 &&
    c.grade_options.every(
      (o, i) =>
        o.rating === [1, 3, 4][i] &&
        o.label === ["again", "good", "easy"][i] &&
        typeof o.interval_label === "string",
    )
  );
}
