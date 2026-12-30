import { fsrs, State, StrategyMode, createEmptyCard, type TSchedulerStrategy, type Card, type Grade } from "ts-fsrs";
import type { ProductProfile } from "../auth/session-api";
import type { GradeOption } from "../study/types";

// Store dates as ISO strings; restore actual Date objects before calling FSRS.
// This is persistent scheduling data, rather than the server's display cache.
export type Memory = Omit<Card, "due" | "last_review"> & { due: string; last_review?: string; automaticity?: number };
export function freshMemory(at: Date): Memory { return encode(createEmptyCard(at)); }
export function encode(card: Card): Memory {
  return { ...card, due: card.due.toISOString(), last_review: card.last_review?.toISOString() };
}
export function dateKey(at: Date, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (name: string) => parts.find(p => p.type === name)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
const dayNumber = (at: Date, zone: string) => Date.parse(dateKey(at, zone)) / 86400000;
export function nextDay(at: Date, days: number, zone: string) {
  const target = (dayNumber(at, zone) + days) * 86400000;
  let guess = target;
  // Converting the local midnight back to UTC must account for daylight saving.
  for (let i = 0; i < 4; i++) {
    const p = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess));
    const n = (type: string) => Number(p.find(x => x.type === type)!.value);
    const represented = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
    const change = target - represented;
    guess += change;
    if (!change) break;
  }
  return new Date(guess);
}
export function schedule(memory: Memory, rating: 1 | 3 | 4, at: Date, profile: ProductProfile, fuzz = true): Memory {
  const engine = fsrs({ request_retention: profile.request_retention ?? 0.9, maximum_interval: 36500, enable_fuzz: fuzz, enable_short_term: true, learning_steps: ["1m", "10m"], relearning_steps: ["10m"] });
  // Match Service's calendar days, rather than treating each day as 24 UTC hours.
  // Service uses this same runtime extension point in the pinned 5.4.1.
  // Its declaration is private; the selected constructor still exists at runtime.
  type CalendarBase = { last: Card; current: Card; review_time: Date; elapsed_days: number; init(): void };
  const Base = (engine as unknown as { Scheduler: new (...args: unknown[]) => CalendarBase }).Scheduler;
  class LocalDayScheduler extends Base {
    init() {
      super.init();
      if (this.last.state !== State.New && this.last.last_review) {
        this.elapsed_days = dayNumber(this.review_time, profile.study_time_zone) - dayNumber(this.last.last_review, profile.study_time_zone);
        this.current.elapsed_days = this.elapsed_days;
      }
    }
  }
  engine.useStrategy(StrategyMode.SCHEDULER, LocalDayScheduler as unknown as TSchedulerStrategy);
  const card: Card = { ...memory, due: new Date(memory.due), last_review: memory.last_review ? new Date(memory.last_review) : undefined };
  const result = engine.next(card, at, rating as Grade).card;
  if (result.scheduled_days > 0) result.due = nextDay(at, result.scheduled_days, profile.study_time_zone);
  if (rating === 1) {
    result.due = new Date(at.getTime() + (profile.again_delay_minutes ?? 10) * 60000);
    result.scheduled_days = 0;
  }
  return encode(result);
}
export function ratings(memory: Memory, at: Date, profile: ProductProfile): GradeOption[] {
  return ([1, 3, 4] as const).map((rating, index) => {
    const next = schedule(memory, rating, at, profile);
    const seconds = next.scheduled_days ? next.scheduled_days * 86400 : Math.max(0, Math.round((Date.parse(next.due) - at.getTime()) / 1000));
    return { rating, label: (["again", "good", "easy"] as const)[index], interval_seconds: seconds, interval_label: String(seconds) };
  });
}
