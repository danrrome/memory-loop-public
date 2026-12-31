/** Personal sends the user's credential only to the fixed OpenAI endpoint.
 * The shared pipeline needs only responses.create, so no server SDK or Node
 * filesystem shim is shipped to Android. Retries are always explicit. */
export type PersonalProviderOptions = {
  apiKey: string;
  onCompleted?: (event:string)=>void;
  signal?: AbortSignal;
  fetch?: typeof fetch;
};
export class PersonalProviderError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
    this.name = "PersonalProviderError";
  }
}
export function createPersonalOpenAIClient(options: PersonalProviderOptions) {
  async function request(path: "responses" | "images/generations", body: Record<string, unknown>) {
    if (!options.apiKey) throw new PersonalProviderError("PERSONAL_KEY_REQUIRED", 401);
    if (options.signal?.aborted) throw new PersonalProviderError("CANCELLED", 499);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    options.signal?.addEventListener("abort", cancel);
    const timer = setTimeout(cancel, path === "responses" ? 120_000 : 180_000);
    try {
      const response = await (options.fetch || fetch)("https://api.openai.com/v1/" + path, {
        method: "POST", redirect: "error", signal: controller.signal,
        headers: { Authorization: "Bearer " + options.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(path === "responses" ? { ...body, store: false, stream: false } : body),
      });
      const maximum = (path === "responses" ? 4 : 16) * 1024 * 1024;
      if (Number(response.headers.get("content-length")) > maximum)
        throw new PersonalProviderError("PERSONAL_PROVIDER_RESPONSE_INVALID", 502);
      const text = await response.text();
      if (text.length > maximum) throw new PersonalProviderError("PERSONAL_PROVIDER_RESPONSE_INVALID", 502);
      let result;
      try { result = JSON.parse(text); }
      catch { throw new PersonalProviderError("PERSONAL_PROVIDER_RESPONSE_INVALID", 502); }
      if (!response.ok || result.error) {
        const code = result.error?.code || result.error?.type;
        // Never surface raw provider messages, request headers or body text.
        if (["insufficient_quota", "billing_hard_limit_reached", "credits_exhausted"].includes(code))
          throw new PersonalProviderError(code, response.status);
        // A retired or inaccessible image model is different from a bad
        // key or an exhausted balance. Keep raw provider details private.
        if (path === "images/generations" && (code === "model_not_found" ||
            (response.status === 400 && result.error?.param === "model"))) {
          throw new PersonalProviderError("PERSONAL_IMAGE_MODEL_UNAVAILABLE", response.status);
        }
        throw new PersonalProviderError(response.status === 401 ? "PERSONAL_KEY_REJECTED"
          : response.status === 429 ? "RATE_LIMITED" : "PERSONAL_PROVIDER_UNAVAILABLE", response.status);
      }
      if (path === "images/generations") {
        if (!Array.isArray(result.data) || result.data.length !== 1 || typeof result.data[0]?.b64_json !== "string")
          throw new PersonalProviderError("PERSONAL_PROVIDER_RESPONSE_INVALID", 502);
        return result;
      }
      if (!["completed", "incomplete"].includes(result.status))
        throw new PersonalProviderError("PERSONAL_PROVIDER_RESPONSE_INVALID", 502);
      const output = Array.isArray(result.output) ? result.output : [];
      const outputText = output.flatMap((item: { content?: unknown[] }) => Array.isArray(item.content) ? item.content : [])
        .filter((item: any) => item?.type === "output_text" && typeof item.text === "string")
        .map((item: any) => item.text).join("");
      const event = (body.text as {format?:{name?:string}} | undefined)?.format?.name;
      if (result.status==="completed" && outputText && event) options.onCompleted?.(event);
      return { ...result, output_text: outputText };
    } catch (error) {
      if (error instanceof PersonalProviderError) throw error;
      throw new PersonalProviderError(options.signal?.aborted ? "CANCELLED"
        : controller.signal.aborted ? "PERSONAL_PROVIDER_TIMEOUT" : "PERSONAL_PROVIDER_UNAVAILABLE", 503);
    } finally {
      clearTimeout(timer); options.signal?.removeEventListener("abort", cancel);
    }
  }
  return { responses: { create: (body: Record<string, unknown>) => request("responses", body) },
    images: { generate: (body: Record<string, unknown>) => request("images/generations", body) } };
}
