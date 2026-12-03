import { objectOnly, resourceId } from "./http.mjs";
import { ownDeck } from "./decks.mjs";
import { ProductApiError } from "./errors.mjs";
export const suggestionOperation = "POST /api/v1/notes/suggestions";
export async function suggestNote(client, context, { body, noteSuggestions }) {
  objectOnly(
    body,
    ["deck_id", "word", "sentence", "source", "mode"],
    ["deck_id", "word", "mode"],
  );
  resourceId(body.deck_id);
  if (
    typeof body.word !== "string" ||
    !body.word.trim() ||
    body.word.length > 200 ||
    !["dictionary", "ai"].includes(body.mode) ||
    ["sentence", "source"].some(
      (k) =>
        body[k] !== undefined &&
        (typeof body[k] !== "string" || body[k].length > 5000),
    )
  )
    throw new ProductApiError("INVALID_REQUEST");
  await ownDeck(client, context, body.deck_id);
  // Compatibility endpoint: new clients use the durable, budgeted /jobs API.
  return {
    status: "unavailable",
    fields: {},
    sources: [],
    ai_used: false,
    warning_code: "BACKGROUND_REQUIRED",
  };
}
