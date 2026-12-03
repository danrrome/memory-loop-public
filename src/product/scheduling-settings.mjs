import { ProductApiError } from "./errors.mjs";
import { generatorParameters } from "ts-fsrs";
import { validateAgainDelayMinutes } from "../app-settings.mjs";
export const schedulerVersion = "ts-fsrs@5.4.1/calendar-v1";
// Публичный выбор частоты меняет только цель запоминания, не историю карточек.
export const reviewRetentionOptions = Object.freeze([0.85, 0.875, 0.9, 0.925, 0.95]);
export function validateReviewRetention(value) {
  if (!reviewRetentionOptions.includes(value))
    throw new ProductApiError("INVALID_REQUEST");
  return value;
}
export const defaultParameters = Object.freeze({
  request_retention: 0.9,
  maximum_interval: 36500,
  enable_fuzz: true,
  enable_short_term: true,
  learning_steps: Object.freeze(["1m", "10m"]),
  relearning_steps: Object.freeze(["10m"]),
});
export function normalizeParameters(value = {}) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !Object.hasOwn(defaultParameters, k))
  )
    throw new ProductApiError("INVALID_REQUEST");
  const p = { ...defaultParameters, ...value };
  if (
    !Number.isFinite(p.request_retention) ||
    p.request_retention < 0.7 ||
    p.request_retention > 0.99 ||
    !Number.isInteger(p.maximum_interval) ||
    p.maximum_interval < 1 ||
    p.maximum_interval > 36500 ||
    typeof p.enable_fuzz !== "boolean" ||
    typeof p.enable_short_term !== "boolean"
  )
    throw new ProductApiError("INVALID_REQUEST");
  for (const key of ["learning_steps", "relearning_steps"])
    if (
      !Array.isArray(p[key]) ||
      p[key].length > 8 ||
      p[key].some(
        (s) => typeof s !== "string" || !/^[1-9]\d{0,3}(m|h|d)$/.test(s),
      )
    )
      throw new ProductApiError("INVALID_REQUEST");
  return {
    ...p,
    learning_steps: [...p.learning_steps],
    relearning_steps: [...p.relearning_steps],
  };
}
export async function readSchedulingSettings(client, context) {
  const {
    rows: [row],
  } = await client.query(
    "SELECT study_timezone,fsrs_parameters,again_delay_minutes,updated_at FROM product.user_settings WHERE user_id=$1",
    [context.userId],
  );
  if (!row) throw new ProductApiError("NOT_FOUND");
  return {
    time_zone: row.study_timezone,
    parameters: normalizeParameters(row.fsrs_parameters),
    again_delay_minutes: validateAgainDelayMinutes(row.again_delay_minutes),
    settings_updated_at: new Date(row.updated_at).toISOString(),
    scheduler_version: schedulerVersion,
  };
}
export function schedulingSnapshot(config) {
  return {
    scheduler_version: config.scheduler_version,
    study_time_zone: config.time_zone,
    settings_updated_at: config.settings_updated_at,
    parameters: generatorParameters(normalizeParameters(config.parameters)),
    ...(config.again_delay_minutes === undefined ? {} : { again_delay_minutes: validateAgainDelayMinutes(config.again_delay_minutes) }),
  };
}
