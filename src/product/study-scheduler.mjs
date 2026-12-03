import { fsrs, State, StrategyMode } from "ts-fsrs";
import { studyDaysBetween, studyDayAfter } from "../day-boundary.mjs";
import { rowToFsrsCard, formatInterval } from "../scheduler.mjs";
export const productRatings = [1, 3, 4];
import { normalizeParameters } from "./scheduling-settings.mjs";
import { validateAgainDelayMinutes } from "../app-settings.mjs";
function settings(value) {
  return typeof value === "string"
    ? { time_zone: value, parameters: normalizeParameters() }
    : { ...value, parameters: normalizeParameters(value.parameters) };
}
function engine(config) {
  const timeZone = config.time_zone;
  const scheduler = fsrs(normalizeParameters(config.parameters));
  class OwnerDayScheduler extends scheduler.Scheduler {
    init() {
      super.init();
      if (this.last.state !== State.New && this.last.last_review) {
        this.elapsed_days = studyDaysBetween(
          this.last.last_review,
          this.review_time,
          timeZone,
        );
        this.current.elapsed_days = this.elapsed_days;
      }
    }
  }
  scheduler.useStrategy(StrategyMode.SCHEDULER, OwnerDayScheduler);
  return scheduler;
}
function align(result, timeZone) {
  if (result.card.scheduled_days > 0 && result.card.last_review)
    result.card.due = studyDayAfter(
      result.card.last_review,
      result.card.scheduled_days,
      timeZone,
    );
  return result;
}
function againDelay(result, rating, at, config) {
  if (rating === 1 && config.again_delay_minutes !== undefined) {
    result.card.due = new Date(at.getTime() + validateAgainDelayMinutes(config.again_delay_minutes) * 60000);
    result.card.scheduled_days = 0;
  }
  return result;
}
export function applyProductRating(row, rating, at, timeZone) {
  if (!productRatings.includes(rating))
    throw new RangeError("Invalid product rating.");
  const config = settings(timeZone);
  return againDelay(align(
    engine(config).next(rowToFsrsCard(row), at, rating),
    config.time_zone,
  ), rating, at, config);
}
export function previewProductRatings(row, at, timeZone) {
  const config = settings(timeZone);
  const result = engine(config).repeat(rowToFsrsCard(row), at);
  const labels = { 1: "again", 3: "good", 4: "easy" };
  return productRatings.map((rating) => {
    const next = againDelay(align(result[rating], config.time_zone), rating, at, config);
    return {
      rating,
      label: labels[rating],
      interval_seconds: Math.max(
        0,
        Math.round(
          (next.card.scheduled_days > 0
            ? next.card.scheduled_days * 86400000
            : next.card.due - at) / 1000,
        ),
      ),
      interval_label: formatInterval(
        next.card.scheduled_days > 0
          ? next.card.scheduled_days * 86400000
          : next.card.due - at,
      ),
    };
  });
}
