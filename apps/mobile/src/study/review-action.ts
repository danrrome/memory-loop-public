import { isQueue, type StudyQueue, type Grade, type StudyCard, type StudyScope } from "./types";
export type ReviewBody = {
  review_id: string;
  card_id: string;
  expected_version: number;
  expected_note_version: number;
  rating: Grade;
  typing?: { answer: string; give_up: boolean };
};
export type PendingReview = {
  format_version: 1;
  owner: string;
  scope: StudyScope;
  body: ReviewBody;
};
export type ReviewReceipt = {
  next?: StudyQueue;
  review_id: string;
  card_id: string;
  card_version: number;
  answered_at: string;
  automaticity?: number;
  due: string;
  rating: Grade;
  replayed: boolean;
};
export type PendingStore = {
  read: (owner: string) => Promise<PendingReview | null>;
  write: (pending: PendingReview) => Promise<void>;
  clear: (owner: string, reviewId?: string) => Promise<void>;
};
export function reviewAction(
  owner: string,
  scope: StudyScope,
  card: StudyCard,
  rating: Grade,
  newId: () => string,
  typing?: ReviewBody['typing'],
): PendingReview {
  if (![1, 3, 4].includes(rating)) throw Error("Invalid grade");
  return Object.freeze({
    format_version: 1,
    owner,
    scope: Object.freeze({ ...scope }),
    body: Object.freeze({
      review_id: newId(),
      card_id: card.id,
      expected_version: card.version,
      expected_note_version: card.note_version,
      rating,
      ...(typing ? {typing:Object.freeze({...typing})} : {}),
    }),
  });
}
export function isReceipt(v: unknown): v is ReviewReceipt {
  const r = v as ReviewReceipt;
  return (
    !!r &&
    /^[0-9a-f-]{36}$/.test(r.review_id) &&
    /^[1-9]\d*$/.test(r.card_id) &&
    Number.isSafeInteger(r.card_version) &&
    r.card_version > 0 &&
    Number.isFinite(Date.parse(r.answered_at)) &&
    Number.isFinite(Date.parse(r.due)) &&
    [1, 3, 4].includes(r.rating) &&
    typeof r.replayed === "boolean" &&
    (r.next === undefined || isQueue(r.next))
  );
}
export function matchesReceipt(r: ReviewReceipt, p: PendingReview) {
  return (
    r.review_id === p.body.review_id &&
    r.card_id === p.body.card_id &&
    r.rating === p.body.rating &&
    r.card_version === p.body.expected_version + 1
  );
}
export function isPending(
  value: unknown,
  owner: string,
): value is PendingReview {
  const p = value as PendingReview;
  return (
    !!p &&
    p.format_version === 1 &&
    p.owner === owner &&
    typeof owner === "string" &&
    owner.length > 0 &&
    owner.length <= 100 &&
    Object.keys(p).sort().join(",") === "body,format_version,owner,scope" &&
    !!p.scope &&
    /^[1-9]\d*$/.test(p.scope.deck_id) &&
    typeof p.scope.include_children === "boolean" &&
    Object.keys(p.scope).sort().join(",") === "deck_id,include_children" &&
    !!p.body &&
    ["card_id,expected_note_version,expected_version,rating,review_id", "card_id,expected_note_version,expected_version,rating,review_id,typing"].includes(Object.keys(p.body).sort().join(",")) &&
    (p.body.typing === undefined || (!!p.body.typing && typeof p.body.typing.answer === 'string' && p.body.typing.answer.length <= 512 && typeof p.body.typing.give_up === 'boolean' && Object.keys(p.body.typing).sort().join(',') === 'answer,give_up' && p.body.rating === (p.body.typing.give_up ? 1 : 4))) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      p.body.review_id,
    ) &&
    /^[1-9]\d*$/.test(p.body.card_id) &&
    Number.isSafeInteger(p.body.expected_version) &&
    p.body.expected_version > 0 &&
    Number.isSafeInteger(p.body.expected_note_version) &&
    p.body.expected_note_version > 0 &&
    [1, 3, 4].includes(p.body.rating)
  );
}
export function memoryPendingStore(): PendingStore {
  const pending = new Map<string, PendingReview>();
  return {
    read: async (owner) => pending.get(owner) || null,
    write: async (value) => {
      pending.set(value.owner, JSON.parse(JSON.stringify(value)));
    },
    clear: async (owner, id) => {
      if (!id || pending.get(owner)?.body.review_id === id)
        pending.delete(owner);
    },
  };
}
