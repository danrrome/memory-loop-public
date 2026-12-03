import { validateAgainDelayMinutes } from './app-settings.mjs';
import { Rating, State, StrategyMode, fsrs } from "ts-fsrs";
import { studyDayAfter, studyDaysBetween } from "./day-boundary.mjs";

const scheduler = fsrs({
  request_retention: 0.9,
  maximum_interval: 36500,
  enable_fuzz: true,
  enable_short_term: true,
  learning_steps: ["1m", "10m"],
  relearning_steps: ["10m"],
});

// ts-fsrs по умолчанию считает смену даты в UTC. Через штатную стратегию
// меняем только границу суток; формулы, веса, fuzz и learning steps прежние.
class StudyDayScheduler extends scheduler.Scheduler {
  init() {
    super.init();
    if (this.last.state !== State.New && this.last.last_review) {
      this.elapsed_days = studyDaysBetween(this.last.last_review, this.review_time);
      this.current.elapsed_days = this.elapsed_days;
    }
  }
}
scheduler.useStrategy(StrategyMode.SCHEDULER, StudyDayScheduler);

export function calendarReviewDue(card, timeZone) {
  if (card.state === State.New || card.scheduled_days === 0) return new Date(card.due);
  if (!card.last_review) throw new RangeError("У междневной карточки отсутствует last_review.");
  return studyDayAfter(card.last_review, card.scheduled_days, timeZone);
}

function alignReviewDate(result) {
  result.card.due = calendarReviewDue(result.card);
  return result;
}

export const RATINGS = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy];

export const RATING_NAMES = {
  [Rating.Again]: "Снова",
  [Rating.Hard]: "Трудно",
  [Rating.Good]: "Хорошо",
  [Rating.Easy]: "Легко",
};

export function rowToFsrsCard(row) {
  return {
    due: new Date(row.due),
    stability: row.stability,
    difficulty: row.difficulty,
    elapsed_days: row.elapsed_days,
    scheduled_days: row.scheduled_days,
    learning_steps: row.learning_steps,
    reps: row.reps,
    lapses: row.lapses,
    state: row.state,
    last_review: row.last_review ? new Date(row.last_review) : undefined,
  };
}

export function fsrsCardToRow(card) {
  return {
    due: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    last_review: card.last_review?.toISOString() ?? null,
  };
}

export function previewRatings(row, reviewedAt = new Date(), options = {}) {
  const preview = scheduler.repeat(rowToFsrsCard(row), reviewedAt);
  for (const rating of RATINGS) {alignReviewDate(preview[rating]); applyAgainDelay(preview[rating], rating, reviewedAt, options);}
  return Object.fromEntries(
    RATINGS.map((rating) => [
      rating,
      {
        rating,
        label: RATING_NAMES[rating],
        interval: formatInterval(preview[rating].card.scheduled_days > 0
          ? preview[rating].card.scheduled_days * 86400000
          : preview[rating].card.due - reviewedAt),
        due: preview[rating].card.due.toISOString(),
      },
    ]),
  );
}

export function applyRating(row, rating, reviewedAt = new Date(), options = {}) {
  if (!RATINGS.includes(rating)) {
    throw new RangeError("Оценка должна быть числом от 1 до 4.");
  }

  const result = alignReviewDate(scheduler.next(rowToFsrsCard(row), reviewedAt, rating));
  return applyAgainDelay(result, rating, reviewedAt, options);
}

// Память и переход состояния вычисляет FSRS. Пользователь управляет только
// временем следующего показа после Again; остальные оценки остаются прежними.
function applyAgainDelay(result, rating, reviewedAt, options) {
  if (rating !== Rating.Again || options.againDelayMinutes === undefined) return result;
  const minutes = validateAgainDelayMinutes(options.againDelayMinutes);
  result.card.due = new Date(reviewedAt.getTime() + minutes * 60000);
  result.card.scheduled_days = 0;
  return result;
}

export function formatInterval(milliseconds) {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return "<1 мин";

  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} мин`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ч`;

  const days = Math.round(hours / 24);
  if (days < 30) return `${days} д`;
  if (days < 365) return `${Math.round(days / 30)} мес`;
  return `${Math.round(days / 365)} г`;
}
