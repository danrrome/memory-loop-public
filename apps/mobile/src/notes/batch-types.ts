import { messages, type MessageKey } from "../locales/messages";
export type BatchFile = {
  id: string;
  name: string;
  mime: string;
  uri?: string;
  uploadKey: string;
  registerKey: string;
  assetId?: string;
  registered?: boolean;
};
export type UploadDraft = {
  deck: string;
  words: string;
  mode: "none" | "upload" | "generate";
  style: string;
  files: BatchFile[];
  createKey: string;
  runKey: string;
  batchId?: string;
  submitted?: boolean;
  runSample?: boolean;
  frozen?: boolean;
  creationAttempted?: boolean;
};
export type BatchItem = {
  id: string;
  word: string;
  version: number;
  ordinal: number;
  status: "ready" | "waiting" | "inactive";
  inactive_reason: string;
  image: null | { asset_id: string; mime_type: string };
  job: null | {
    id: string;
    status: string;
    error_code: string | null;
    kind: string;
  };
};
export type NoteBatch = {
  id: string;
  deck_id: string;
  mode: "none" | "upload" | "generate";
  style: string;
  expected_images: number;
  uploaded_images: number;
  running_jobs?: number;
  blocked_reason?: string;
  items: BatchItem[];
};
export function isBatch(value: unknown): value is NoteBatch {
  const b = value as NoteBatch;
  return (
    !!b &&
    /^[0-9a-f-]{36}$/.test(b.id) &&
    ["none", "upload", "generate"].includes(b.mode) &&
    typeof b.style === "string" &&
    typeof b.deck_id === "string" &&
    Number.isInteger(b.expected_images) &&
    b.expected_images >= 0 &&
    b.expected_images <= 100 &&
    Number.isInteger(b.uploaded_images) &&
    Array.isArray(b.items) &&
    b.items.length <= 100 &&
    b.items.every(
      (i) =>
        i &&
        /^\d+$/.test(i.id) &&
        typeof i.word === "string" &&
        typeof i.inactive_reason === "string" &&
        ["ready", "waiting", "inactive"].includes(i.status) &&
        (!i.image ||
          (/^[0-9a-f-]{36}$/.test(i.image.asset_id) &&
            /^image\/(png|jpeg|webp)$/.test(i.image.mime_type))),
    )
  );
}
export const batchWords = (text: string) =>
  text
    .split(/\r?\n/)
    .map((w) => w.trim())
    .filter(Boolean);
export function inactiveLabel(reason: string, english = false) {
  const labels: Record<string, MessageKey> = {
    GENERATING_AUDIO: "batch_generating_speech",
    WAITING: "batch_waiting_to_start",
    QUEUED: "queued_bc482e",
    PROCESSING: "batch_preparing",
    GENERATING_IMAGE: "batch_generating_image",
    CONTEXT_REQUIRED: "batch_no_readable_subtitles_or_context",
    QUALITY_CHECK_FAILED: "batch_analysis_did_not_pass_review",
    AI_CREDITS_EXHAUSTED: "batch_ai_credits_exhausted",
    OUTCOME_UNKNOWN: "batch_provider_response_lost_check_before_retrying",
    NO_APPROVED_NOTE: "batch_a_reviewed_analysis_is_needed_first",
    CONTEXT_MATCH_FAILED: "batch_could_not_match_frames_to_words",
    MOVIES_REQUIRE_OWN_FRAME: "batch_movies_require_your_own_frame",
  };
  return messages(english ? "en" : "ru")(
    labels[reason] || "batch_could_not_prepare_this_card",
  );
}
