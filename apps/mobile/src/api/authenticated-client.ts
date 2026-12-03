import { retryRead } from "./read-retry";
import type { OwnerCache, Cached } from "../cache/owner-cache";
import { validTicket, type MediaTicket } from "../cards/media-ticket";
import type { AuthSessionController } from "../auth/session-controller";
export class ProductApiFailure extends Error {
  constructor(
    public code: string,
    public uncertain = false,
    public retryable = false,
  ) {
    super(code);
    this.name = "ProductApiFailure";
  }
}
export type MutationIntent = {
  method: "POST" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  key: string;
};
export class AuthenticatedClient {
  private mediaActive = 0;
  private mediaWaiters: Array<() => void> = [];

  // Reserve a slot before requesting a ticket. Queued images therefore never
  // wait with an expired ticket, and leaving the screen cancels unstarted work.
  private mediaSlot(signal?: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new ProductApiFailure("CANCELLED"));
      const cancelled = () => {
        const index = this.mediaWaiters.indexOf(begin);
        if (index >= 0) this.mediaWaiters.splice(index, 1);
        reject(new ProductApiFailure("CANCELLED"));
      };
      const begin = () => {
        signal?.removeEventListener("abort", cancelled);
        this.mediaActive++;
        resolve(() => {
          this.mediaActive--;
          this.mediaWaiters.shift()?.();
        });
      };
      signal?.addEventListener("abort", cancelled, { once: true });
      if (this.mediaActive < 3) begin();
      else this.mediaWaiters.push(begin);
    });
  }
  constructor(
    private base: string,
    private controller: AuthSessionController,
    private fetcher: typeof fetch = fetch,
    public cache?: OwnerCache,
  ) {}
  canWrite(owner?: string) {
    const state = this.controller.snapshot();
    return (
      state.status === "signed-in" &&
      (owner === undefined || state.profile?.id === owner)
    );
  }
  // Explicit display-only read: study queues, statistics and receipts never use it.
  async read<T>(
    owner: string,
    path: string,
    validate: (v: unknown) => v is T,
    options: {
      signal?: AbortSignal;
      onCached?: (entry: Cached<T>) => void;
    } = {},
  ): Promise<T> {
    if (!/^\/(me$|decks(?:[/?]|$)|notes(?:[/?]|$)|cards(?:[/?]|$))/.test(path))
      throw new ProductApiFailure("INVALID_REQUEST");
    const epoch = this.cache?.epoch();
    const cached = await this.cache?.get(owner, path, validate);
    if (options.signal?.aborted) throw new ProductApiFailure("CANCELLED");
    if (cached) {
      this.cache?.showCached(path, cached.savedAt);
      options.onCached?.(cached);
    }
    try {
      const result = await this.request(
        owner,
        path,
        validate,
        undefined,
        options,
      );
      await this.cache?.put(owner, path, result, epoch);
      if (
        this.cache &&
        (!this.cache.isOwner(owner) || epoch !== this.cache.epoch())
      )
        throw new ProductApiFailure("SESSION_CHANGED");
      this.cache?.showFresh(path);
      return result;
    } catch (error) {
      if (
        error instanceof ProductApiFailure &&
        ["NETWORK", "OFFLINE", "SERVER"].includes(error.code)
      ) {
        this.controller.markOffline(owner);
        if (
          cached &&
          this.cache?.isOwner(owner) &&
          epoch === this.cache.epoch()
        )
          return cached.value;
      }
      throw error;
    }
  }
  async request<T>(
    owner: string,
    path: string,
    validate: (value: unknown) => value is T,
    intent?: MutationIntent,
    options: {
      signal?: AbortSignal;
      timeoutMs?: number;
      upload?: Uint8Array;
      uploadMime?: string;
    } = {},
  ): Promise<T> {
    const controller = new AbortController(),
      abort = () => controller.abort();
    const timeout = setTimeout(
      abort,
      Math.min(options.timeoutMs || 10000, 120000),
    );
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    try {
      const operation = () =>
        this.performRequest(
          owner,
          path,
          validate,
          intent,
          controller.signal,
          options.upload,
          options.uploadMime,
        );
      const result = await (intent
        ? operation()
        : retryRead(
            operation,
            controller.signal,
            (e) =>
              e instanceof ProductApiFailure &&
              (e.code === "NETWORK" || e.retryable),
          ));
      if (options.signal?.aborted)
        throw new ProductApiFailure("CANCELLED", Boolean(intent));
      if (intent) {
        const target = path.split("?")[0];
        // Bulk uploads only add owned resources. Keep immutable media bytes so
        //100 small writes do not repeatedly erase the learner's existing cache.
        // Every later use still obtains a fresh authorization ticket.
        const preserveMedia =
          intent.method === "POST" &&
          (["/reviews", "/media", "/jobs"].includes(target) ||
            /^\/batches(?:\/|$)/.test(target));
        await this.cache?.invalidate(owner, preserveMedia);
      }
      if (this.controller.snapshot().profile?.id !== owner)
        throw new ProductApiFailure("SESSION_CHANGED", Boolean(intent));
      return result;
    } catch (error) {
      if (
        error instanceof ProductApiFailure &&
        error.code === "NOT_FOUND" &&
        /^\/(notes|cards|decks|media)([/?]|$)/.test(path)
      )
        await this.cache?.invalidate(owner);
      if (options.signal?.aborted)
        throw new ProductApiFailure("CANCELLED", Boolean(intent));
      if (
        error instanceof ProductApiFailure &&
        (error.code === "NETWORK" || error.retryable)
      )
        this.controller.markOffline(owner);
      throw error;
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
    }
  }
  private async performRequest<T>(
    owner: string,
    path: string,
    validate: (value: unknown) => value is T,
    intent: MutationIntent | undefined,
    signal: AbortSignal,
    upload?: Uint8Array,
    uploadMime = "application/zip",
  ): Promise<T> {
    if (
      !/^\/(me|decks|notes|cards|media|study|reviews|statistics|jobs|imports|generation-usage|account|starter-packs|batches)(\/|\?|$)/.test(
        path,
      ) ||
      path.includes("..") ||
      path.includes("#")
    )
      throw new ProductApiFailure("INVALID_REQUEST");
    if (
      upload &&
      (path !== "/media" ||
        intent?.method !== "POST" ||
        !(
          (uploadMime === "application/zip" &&
            upload.length <= 64 * 1024 * 1024 &&
            upload[0] === 0x50 &&
            upload[1] === 0x4b) ||
          (/^image\/(png|jpeg|webp|gif)$/.test(uploadMime) &&
            upload.length > 0 &&
            upload.length <= 8 * 1024 * 1024)
        ))
    )
      throw new ProductApiFailure("INVALID_REQUEST");
    const scope = await this.controller.requestScope(owner);
    if (!scope)
      throw new ProductApiFailure(
        this.controller.snapshot().status === "offline"
          ? "OFFLINE"
          : "SESSION_CHANGED",
      );
    if (signal.aborted) throw new ProductApiFailure("OFFLINE");
    let response: Response;
    try {
      const fetcher = this.fetcher;
      response = await fetcher(this.base + path, {
        method: intent?.method || "GET",
        redirect: "error",
        signal,
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${scope.accessToken}`,
          ...(intent ? { "Idempotency-Key": intent.key } : {}),
          ...(upload
            ? { "Content-Type": uploadMime }
            : intent?.body !== undefined
              ? { "Content-Type": "application/json" }
              : {}),
        },
        ...(upload
          ? { body: upload as unknown as BodyInit }
          : intent?.body !== undefined
            ? { body: JSON.stringify(intent.body) }
            : {}),
      });
    } catch {
      throw new ProductApiFailure("NETWORK", Boolean(intent));
    }
    if (!this.controller.scopeIsCurrent(scope))
      throw new ProductApiFailure("SESSION_CHANGED", Boolean(intent));
    if (
      response.url &&
      new URL(response.url).origin !== new URL(this.base).origin
    )
      throw new ProductApiFailure("INVALID_RESPONSE", Boolean(intent));
    if (response.status === 401) {
      await this.controller.rejectServerSession();
      throw new ProductApiFailure("UNAUTHENTICATED");
    }
    if ([502, 503, 504].includes(response.status))
      throw new ProductApiFailure("SERVER", Boolean(intent), true);
    if (response.status === 204 && intent?.method === "DELETE")
      return undefined as T;
    let body: unknown;
    // Aggregated all-time statistics can contain up to 36,600 daily rows, without card contents.
    const responseLimit = path.startsWith("/statistics?")
      ? 16_000_000
      : 2_000_000;
    try {
      if (
        !/^application\/json\b/i.test(
          response.headers.get("content-type") || "",
        ) ||
        Number(response.headers.get("content-length")) > responseLimit
      )
        throw Error();
      const raw = await response.text();
      if (raw.length > responseLimit) throw Error();
      body = JSON.parse(raw);
    } catch {
      throw new ProductApiFailure("INVALID_RESPONSE", Boolean(intent));
    }
    if (!this.controller.scopeIsCurrent(scope))
      throw new ProductApiFailure("SESSION_CHANGED", Boolean(intent));
    if (!response.ok) {
      if (response.status === 403 && this.cache) {
        await this.cache.invalidate(owner);
        await this.controller.retry();
      }
      const code = (body as { error?: { code?: string } })?.error?.code;
      const known = [
        "INVALID_REQUEST",
        "NOT_FOUND",
        "STALE_VERSION",
        "CONFLICT",
        "IDEMPOTENCY_CONFLICT",
        "FORBIDDEN",
        "RATE_LIMITED",
        "AI_CONSENT_REQUIRED",
        "REAUTHENTICATION_REQUIRED",
      ];
      throw new ProductApiFailure(
        known.includes(code || "") ? code! : "SERVER",
        Boolean(intent) && response.status >= 500,
      );
    }
    if (!validate(body))
      throw new ProductApiFailure("INVALID_RESPONSE", Boolean(intent));
    return body;
  }
  async receiveExport(
    owner: string,
    id: string,
    size: number,
    write: (bytes: Uint8Array) => Promise<void>,
    signal?: AbortSignal,
  ) {
    if (
      !/^[0-9a-f-]{36}$/.test(id) ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > 3 * 1024 * 1024 * 1024
    )
      throw new ProductApiFailure("INVALID_REQUEST");
    if (signal?.aborted) throw new ProductApiFailure("CANCELLED");
    const scope = await this.controller.requestScope(owner);
    if (!scope) throw new ProductApiFailure("OFFLINE");
    const abort = new AbortController(),
      stop = () => abort.abort();
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    const off = this.controller.subscribe(() => {
      if (!this.controller.scopeIsCurrent(scope)) stop();
    });
    const timer = setTimeout(stop, 10 * 60 * 1000);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const fetcher = this.fetcher,
        response = await fetcher(
          this.base + "/account/exports/" + id + "/content",
          {
            headers: { Authorization: "Bearer " + scope.accessToken },
            redirect: "error",
            signal: abort.signal,
          },
        );
      if (response.status === 401) {
        await this.controller.rejectServerSession();
        throw new ProductApiFailure("UNAUTHENTICATED");
      }
      if (
        !response.ok ||
        response.headers.get("content-type") !== "application/zip" ||
        Number(response.headers.get("content-length")) !== size ||
        !response.body ||
        (response.url &&
          new URL(response.url).origin !== new URL(this.base).origin)
      )
        throw new ProductApiFailure("INVALID_RESPONSE");
      reader = response.body.getReader();
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (!this.controller.scopeIsCurrent(scope) || abort.signal.aborted)
          throw new ProductApiFailure("SESSION_CHANGED");
        if (done) break;
        received += value.length;
        if (received > size) throw new ProductApiFailure("INVALID_RESPONSE");
        await write(value);
      }
      if (received !== size) throw new ProductApiFailure("INVALID_RESPONSE");
    } finally {
      clearTimeout(timer);
      off();
      signal?.removeEventListener("abort", stop);
      await reader?.cancel().catch(() => {});
    }
  }
  async download(
    owner: string,
    asset: { asset_id: string; mime_type: string },
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    const release = await this.mediaSlot(signal);
    try {
      return await this.downloadOwned(owner, asset, signal);
    } finally {
      release();
    }
  }
  private async downloadOwned(
    owner: string,
    asset: { asset_id: string; mime_type: string },
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    const epoch = this.cache?.epoch(),
      cached = await this.cache?.media(owner, asset.asset_id, asset.mime_type);
    try {
      const bytes = await this.downloadFresh(
        owner,
        asset,
        cached?.value,
        signal,
      );
      if (!cached)
        await this.cache?.putMedia(
          owner,
          asset.asset_id,
          asset.mime_type,
          bytes,
          epoch,
        );
      if (
        this.cache &&
        (!this.cache.isOwner(owner) || epoch !== this.cache.epoch())
      )
        throw new ProductApiFailure("SESSION_CHANGED");
      return bytes;
    } catch (error) {
      if (
        error instanceof ProductApiFailure &&
        ["NETWORK", "OFFLINE", "SERVER"].includes(error.code) &&
        cached &&
        this.cache?.isOwner(owner) &&
        epoch === this.cache.epoch()
      )
        return cached.value;
      throw error;
    }
  }
  private async downloadFresh(
    owner: string,
    asset: { asset_id: string; mime_type: string },
    cached?: Uint8Array,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    if (!/^[0-9a-f-]{36}$/.test(asset.asset_id))
      throw new ProductApiFailure("INVALID_REQUEST");
    const path = "/media/" + asset.asset_id + "/download";
    const ticket = await this.request(
      owner,
      path,
      (v): v is MediaTicket => validTicket(v, this.base, asset.asset_id),
      undefined,
      { signal },
    );
    // Reauthorize the immutable asset before using local bytes. A 401/403/404
    // still takes the normal revocation path; cache never bypasses that check.
    if (cached) return cached;
    const scope = await this.controller.requestScope(owner);
    if (!scope)
      throw new ProductApiFailure(
        this.controller.snapshot().status === "offline"
          ? "OFFLINE"
          : "SESSION_CHANGED",
      );
    const transfer = new AbortController(),
      stop = () => transfer.abort();
    const timer = setTimeout(stop, 15000);
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    try {
      let response: Response;
      try {
        const fetcher = this.fetcher;
        response = await fetcher(ticket.url, {
          headers: { Authorization: `Bearer ${scope.accessToken}` },
          redirect: "error",
          signal: transfer.signal,
        });
      } catch {
        throw new ProductApiFailure(signal?.aborted ? "CANCELLED" : "NETWORK");
      }
      if (!this.controller.scopeIsCurrent(scope))
        throw new ProductApiFailure("SESSION_CHANGED");
      if (response.status === 401) {
        await this.controller.rejectServerSession();
        throw new ProductApiFailure("UNAUTHENTICATED");
      }
      if (response.status === 404) {
        await this.cache?.invalidate(owner);
        throw new ProductApiFailure("NOT_FOUND");
      }
      if (response.status === 403) {
        await this.cache?.invalidate(owner);
        await this.controller.retry();
        throw new ProductApiFailure("FORBIDDEN");
      }
      if (!response.ok) throw new ProductApiFailure("SERVER");
      const mime = (response.headers.get("content-type") || "").split(";")[0];
      const limit = mime.startsWith("image/")
        ? 8 * 1024 * 1024
        : 32 * 1024 * 1024;
      if (
        mime !== asset.mime_type ||
        !/^(image\/(png|jpeg|webp|gif)|audio\/(mpeg|ogg|wav|flac))$/.test(
          mime,
        ) ||
        Number(response.headers.get("content-length")) > limit ||
        (response.url &&
          new URL(response.url).origin !== new URL(this.base).origin)
      )
        throw new ProductApiFailure("INVALID_RESPONSE");
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await response.arrayBuffer());
      } catch {
        throw new ProductApiFailure(signal?.aborted ? "CANCELLED" : "NETWORK");
      }
      if (!this.controller.scopeIsCurrent(scope))
        throw new ProductApiFailure("SESSION_CHANGED");
      if (!bytes.length || bytes.length > limit)
        throw new ProductApiFailure("INVALID_RESPONSE");
      return bytes;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
  }
}
