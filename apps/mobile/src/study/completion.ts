import type { MessageKey } from "../locales/messages";
import type { StudyQueue } from "./types";
type Translate = (key: MessageKey) => string;
export function completionMessage(queue: StudyQueue, t: Translate) {
  switch (queue.empty_reason) {
    case "finished":
      return t("there_are_no_cards_in_this_scope_yet_30005c");
    case "daily_limit":
      return t("today_s_new_card_limit_has_been_reached_53815f");
    case "learning_wait":
      return t("done_for_now_the_next_learning_step_is_not_due_yet_813654");
    case "siblings_buried":
      return t("related_cards_are_deferred_until_the_next_study_da_298c13");
    default:
      return t("done_for_now_no_reviews_are_due_right_now_36968e");
  }
}
export function nextDueLabel(queue: StudyQueue, language: string) {
  if (!queue.next_due_at) return null;
  return new Intl.DateTimeFormat(language === "ru" ? "ru-RU" : "en-US", {
    timeZone: queue.study_time_zone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(queue.next_due_at));
}
