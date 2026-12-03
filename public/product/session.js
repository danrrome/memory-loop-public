let current = null,
  generation = 0;
const requests = new Set();
export const isProduct = () => document.body.dataset.productClient === "true";
export const profile = () => current?.profile || null;
export const sessionVersion = () => generation;
const mediaUrls = new Map();
export function setSession(value) {
  for (const url of mediaUrls.values()) URL.revokeObjectURL(url);
  mediaUrls.clear();
  generation++;
  for (const c of requests) c.abort();
  requests.clear();
  current = value;
}
export async function downloadProductMedia(asset, scope) {
  if (scope !== generation)
    throw Object.assign(Error("Аккаунт изменился."), {
      code: "SESSION_CHANGED",
    });
  if (mediaUrls.has(asset.asset_id)) return mediaUrls.get(asset.asset_id);
  const ticket = await productRequest(
      "/api/v1/media/" + asset.asset_id + "/download",
    ),
    url = new URL(ticket.url);
  if (
    url.origin !== location.origin ||
    url.pathname !== "/api/v1/media/" + asset.asset_id + "/content" ||
    url.searchParams.size !== 1 ||
    !url.searchParams.has("ticket")
  )
    throw Error("Некорректная ссылка на файл.");
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: { "X-Memory-Loop-Account": current.profile.id },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("Файл недоступен.");
  const blob = await response.blob();
  if (scope !== generation)
    throw Object.assign(Error("Аккаунт изменился."), {
      code: "SESSION_CHANGED",
    });
  if (blob.type !== asset.mime_type || blob.size > 32 * 1024 * 1024)
    throw Error("Некорректный файл.");
  const local = URL.createObjectURL(blob);
  mediaUrls.set(asset.asset_id, local);
  return local;
}
export async function productRequest(
  path,
  { method = "GET", body, key, signal } = {},
) {
  const scope = current,
    version = generation;
  if (!scope)
    throw Object.assign(Error("Войдите в аккаунт."), {
      code: "UNAUTHENTICATED",
    });
  if (!path.startsWith("/api/v1/") || path.includes(".."))
    throw Error("Некорректный запрос.");
  const controller = new AbortController(),
    abort = () => controller.abort();
  requests.add(controller);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timeout = setTimeout(abort, 20000);
  try {
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "X-Memory-Loop-Account": scope.profile.id,
        ...(method !== "GET"
          ? {
              "X-CSRF-Token": scope.csrf,
              "Idempotency-Key": key || crypto.randomUUID(),
            }
          : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (version !== generation)
      throw Object.assign(Error("Аккаунт изменился."), {
        code: "SESSION_CHANGED",
      });
    const result = response.status === 204 ? null : await response.json();
    if (version !== generation) throw Error("Аккаунт изменился.");
    if (!response.ok) {
      if (response.status === 401) {
        setSession(null);
        window.dispatchEvent(new Event("memory-loop:session-lost"));
      }
      throw Object.assign(
        Error(result?.error?.message || "Запрос не выполнен."),
        {
          code: result?.error?.code || "SERVER",
          uncertain: method !== "GET" && response.status >= 500,
        },
      );
    }
    return result;
  } catch (e) {
    if (e.code) throw e;
    throw Object.assign(
      Error(
        method === "GET"
          ? "Не удалось загрузить данные."
          : "Ответ сервера не получен. Повторите прежний запрос.",
      ),
      { code: "NETWORK", uncertain: method !== "GET" },
    );
  } finally {
    clearTimeout(timeout);
    requests.delete(controller);
    signal?.removeEventListener("abort", abort);
  }
}
