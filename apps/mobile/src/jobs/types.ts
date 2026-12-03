export type Job = {
  id: string;
  kind: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number;
  error_code: string | null;
  cancel_requested: boolean;
  created_at: string;
  attempts: number;
  deck_id: string | null;
  note_id: string | null;
  result: Record<string, unknown> | null;
};
export type JobPage = { items: Job[]; next_cursor: string | null };
export const terminal = (j: Job) =>
  ["succeeded", "failed", "cancelled"].includes(j.status);
export function isJob(v: unknown): v is Job {
  const j = v as Job;
  return (
    !!j &&
    /^[0-9a-f-]{36}$/.test(j.id) &&
    ["import", "dictionary", "audio", "image", "export"].includes(j.kind) &&
    ["queued", "running", "succeeded", "failed", "cancelled"].includes(
      j.status,
    ) &&
    typeof j.progress === "number" &&
    j.progress >= 0 &&
    j.progress <= 1 &&
    typeof j.cancel_requested === "boolean" &&
    typeof j.created_at === "string" &&
    Number.isInteger(j.attempts) &&
    (j.error_code === null || typeof j.error_code === "string") &&
    (j.result === null ||
      (typeof j.result === "object" && !Array.isArray(j.result)))
  );
}
export const isJobPage = (v: unknown): v is JobPage =>
  !!v &&
  Array.isArray((v as JobPage).items) &&
  (v as JobPage).items.every(isJob) &&
  ((v as JobPage).next_cursor === null ||
    /^[0-9a-f-]{36}$/.test((v as JobPage).next_cursor!));
