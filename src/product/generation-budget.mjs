import { ProductApiError } from "./errors.mjs";
export const generationLimit = 20;
// Keep the existing public default. The closed owner deployment may explicitly
// allow a full100-word batch, including its independently billed image jobs.
export const configuredGenerationLimit = () => {const n=Number(process.env.PRODUCT_GENERATION_DAILY_UNITS || generationLimit);return Number.isInteger(n)&&n>=20&&n<=5000?n:generationLimit;};
export const generationCost = { dictionary: 1, audio: 1, image: 5 };
export async function generationUsage(c, owner) {
  const {
    rows: [r],
  } = await c.query(
    `SELECT COALESCE(sum(g.units) FILTER(WHERE j.status IN ('queued','running','completed') OR j.external_started_at IS NOT NULL),0)::int AS used,
 count(*) FILTER(WHERE j.external_started_at IS NOT NULL AND g.usage IS NULL)::int AS unknown_requests
 FROM product.generation_usage g JOIN product.jobs j ON j.user_id=g.user_id AND j.id=g.job_id WHERE g.user_id=$1 AND g.created_at>now()-interval '24 hours'`,
    [owner.userId],
  );
  return {
    limit: configuredGenerationLimit(),
    used: r.used,
    remaining: Math.max(0, configuredGenerationLimit() - r.used),
    window_hours: 24,
    costs: generationCost,
    unknown_requests: r.unknown_requests,
  };
}
export async function checkGenerationBudget(c, owner, kind) {
  await c.query(
    "SELECT pg_advisory_xact_lock(hashtext('generation-budget'),hashtext($1))",
    [owner.userId],
  );
  if ((await generationUsage(c, owner)).remaining < generationCost[kind])
    throw new ProductApiError("RATE_LIMITED");
}
export async function reserveGeneration(c, owner, job) {
  await c.query(
    "INSERT INTO product.generation_usage(user_id,job_id,units) VALUES($1,$2,$3)",
    [owner.userId, job.id, generationCost[job.kind]],
  );
}
export function safeUsage(value) {
  return Object.fromEntries(
    [
      "input_tokens",
      "output_tokens",
      "total_tokens",
      "input_characters",
      "images",
    ]
      .filter((k) => Number.isSafeInteger(value?.[k]) && value[k] >= 0)
      .map((k) => [k, value[k]]),
  );
}
export async function recordGenerationUsage(c, owner, jobId, usage) {
  await c.query(
    "UPDATE product.generation_usage SET usage=$3,reported_at=now() WHERE user_id=$1 AND job_id=$2",
    [owner.userId, jobId, safeUsage(usage)],
  );
}
