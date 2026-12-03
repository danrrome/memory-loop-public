import { ProductApiError } from "./errors.mjs";
import { objectOnly, version } from "./http.mjs";
import { validateAgainDelayMinutes } from '../app-settings.mjs';
import { normalizeParameters, validateReviewRetention } from './scheduling-settings.mjs';
export async function readProfile(client, context) {
  const {
    rows: [row],
  } = await client.query(
    `SELECT p.user_id::text AS id,p.version,p.display_name,p.onboarding_completed,s.interface_language,
 s.translation_language,s.study_languages,s.study_timezone AS study_time_zone,s.again_delay_minutes,s.fsrs_parameters
 FROM product.profiles p JOIN product.user_settings s ON s.user_id=p.user_id WHERE p.user_id=$1`,
    [context.userId],
  );
  if (!row) throw new ProductApiError("NOT_FOUND");
  // Коэффициенты планировщика не отправляем клиенту; нужен только выбор частоты.
  const { fsrs_parameters, ...profile } = row;
  return { ...profile, request_retention: normalizeParameters(fsrs_parameters).request_retention };
}
export async function updateProfile(client, context, body) {
  objectOnly(
    body,
    [
      "expected_version",
      "display_name",
      "interface_language",
      "translation_language",
      "study_languages",
      "study_time_zone",
      "onboarding_completed",
      "again_delay_minutes",
      "request_retention",
    ],
    ["expected_version"],
  );
  version(body.expected_version);
  if (body.request_retention !== undefined) validateReviewRetention(body.request_retention);
  if (body.again_delay_minutes !== undefined) {
    try { validateAgainDelayMinutes(body.again_delay_minutes); }
    catch { throw new ProductApiError('INVALID_REQUEST'); }
  }
  if (body.onboarding_completed !== undefined && body.onboarding_completed !== true) throw new ProductApiError("INVALID_REQUEST");
  if (Object.keys(body).length < 2)
    throw new ProductApiError("INVALID_REQUEST");
  if (
    body.display_name !== undefined &&
    (typeof body.display_name !== "string" ||
      !body.display_name.trim() ||
      body.display_name.length > 80)
  )
    throw new ProductApiError("INVALID_REQUEST");
  for (const key of ["interface_language", "translation_language"])
    if (body[key] !== undefined && !["ru", "en"].includes(body[key]))
      throw new ProductApiError("INVALID_REQUEST");
  if (
    body.study_languages !== undefined &&
    (!Array.isArray(body.study_languages) ||
      !body.study_languages.length ||
      body.study_languages.length > 2 ||
      new Set(body.study_languages).size !== body.study_languages.length ||
      body.study_languages.some((l) => !["en", "ja"].includes(l)))
  )
    throw new ProductApiError("INVALID_REQUEST");
  if (body.study_time_zone !== undefined) {
    if (
      typeof body.study_time_zone !== "string" ||
      body.study_time_zone.length > 100
    )
      throw new ProductApiError("INVALID_REQUEST");
    try {
      new Intl.DateTimeFormat("en", { timeZone: body.study_time_zone });
    } catch {
      throw new ProductApiError("INVALID_REQUEST");
    }
  }
  const {
    rows: [row],
  } = await client.query(
    "SELECT version FROM product.profiles WHERE user_id=$1 FOR UPDATE",
    [context.userId],
  );
  if (!row) throw new ProductApiError("NOT_FOUND");
  if (row.version !== body.expected_version)
    throw new ProductApiError("STALE_VERSION");
  await client.query(
    "UPDATE product.profiles SET display_name=COALESCE($2,display_name),onboarding_completed=onboarding_completed OR COALESCE($3,false),version=version+1,updated_at=now() WHERE user_id=$1",
    [context.userId, body.display_name?.trim(), body.onboarding_completed],
  );
  const fields = {
    interface_language: "interface_language",
    translation_language: "translation_language",
    study_languages: "study_languages",
    study_time_zone: "study_timezone",
    again_delay_minutes: 'again_delay_minutes',
  };
  const keys = Object.keys(fields).filter((k) => body[k] !== undefined);
  const values = keys.map((k) => body[k]);
  const assignments = keys.map((k, i) => `${fields[k]}=$${i + 2}`);
  if (body.request_retention !== undefined) {
    values.push(body.request_retention);
    // Меняем один JSON-параметр, сохраняя шаги обучения и прочие настройки.
    // UPDATE cards здесь намеренно отсутствует: текущие due остаются прежними.
    assignments.push(`fsrs_parameters=jsonb_set(fsrs_parameters,'{request_retention}',to_jsonb($${values.length + 1}::double precision),true)`);
  }
  if (assignments.length)
    await client.query(
      `UPDATE product.user_settings SET ${assignments.join(",")},updated_at=now() WHERE user_id=$1`,
      [context.userId, ...values],
    );
  return readProfile(client, context);
}
