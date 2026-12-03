import { text } from "../locales/messages";
import type { CacheEntry, CacheStore } from "./store";
export type Cached<T> = { value: T; savedAt: number };
export class OwnerCache {
  private owner: string | null = null;
  private generation = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private problem: string | null = null;
  private viewed = new Map<string, number>();
  private listeners = new Set<() => void>();
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private emit() {
    for (const listener of this.listeners) listener();
  }
  get warning() {
    return this.problem;
  }
  set warning(value: string | null) {
    this.problem = value;
    this.emit();
  }
  oldest() {
    return this.viewed.size ? Math.min(...this.viewed.values()) : null;
  }
  showCached(key: string, saved: number) {
    this.viewed.set(key, saved);
    this.emit();
  }
  showFresh(key: string) {
    if (this.viewed.delete(key)) this.emit();
  }

  constructor(
    private store: CacheStore,
    private namespace: string,
  ) {}
  private scope(owner: string) {
    return JSON.stringify([this.namespace, owner]);
  }
  isOwner(owner: string) {
    return this.owner === owner;
  }
  epoch() {
    return this.generation;
  }
  private serial<T>(fn: () => Promise<T>) {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => {});
    return next;
  }
  async activate(owner: string) {
    if (this.owner === owner) return;
    this.viewed.clear();
    this.emit();
    this.owner = owner;
    this.generation++;
    await this.serial(async () => {
      try {
        await this.store.retain(this.scope(owner));
      } catch {
        this.warning = text(
          "cache_unavailable_server_data_can_still_be_used_wi_b93d02",
        );
      }
    });
  }
  async get<T>(
    owner: string,
    key: string,
    validate: (v: unknown) => v is T,
  ): Promise<Cached<T> | null> {
    const epoch = this.generation;
    if (!this.isOwner(owner) || this.warning) return null;
    return this.serial(async () => {
      try {
        const e = await this.store.get(this.scope(owner), key);
        if (
          !this.isOwner(owner) ||
          epoch !== this.generation ||
          e?.format !== 1 ||
          e.kind !== "json" ||
          !e.text
        )
          return null;
        const value: unknown = JSON.parse(e.text);
        return validate(value) ? { value, savedAt: e.saved } : null;
      } catch {
        this.warning = text("could_not_read_the_cache_f14a8e");
        return null;
      }
    });
  }
  async put(
    owner: string,
    key: string,
    value: unknown,
    epoch = this.generation,
  ) {
    const text = JSON.stringify(value),
      now = Date.now();
    await this.write(
      owner,
      {
        key,
        kind: "json",
        format: 1,
        text,
        bytes: null,
        mime: null,
        saved: now,
        touched: now,
        size: new TextEncoder().encode(text).length,
      },
      epoch,
    );
  }
  async media(
    owner: string,
    id: string,
    mime: string,
  ): Promise<Cached<Uint8Array> | null> {
    const epoch = this.generation;
    if (!this.isOwner(owner) || this.warning) return null;
    return this.serial(async () => {
      try {
        const e = await this.store.get(this.scope(owner), "media:" + id);
        return this.isOwner(owner) &&
          epoch === this.generation &&
          e?.format === 1 &&
          e.kind === "media" &&
          e.mime === mime &&
          e.bytes
          ? { value: new Uint8Array(e.bytes), savedAt: e.saved }
          : null;
      } catch {
        this.warning = text("could_not_read_cached_media_a95cef");
        return null;
      }
    });
  }
  async putMedia(
    owner: string,
    id: string,
    mime: string,
    bytes: Uint8Array,
    epoch = this.generation,
  ) {
    const limit = mime.startsWith("image/")
      ? 8 * 1024 * 1024
      : 32 * 1024 * 1024;
    if (
      !/^(image\/(png|jpeg|webp|gif)|audio\/(mpeg|ogg|wav|flac))$/.test(mime) ||
      !bytes.length ||
      bytes.length > limit
    )
      return;
    const now = Date.now();
    await this.write(
      owner,
      {
        key: "media:" + id,
        kind: "media",
        format: 1,
        text: null,
        bytes,
        mime,
        saved: now,
        touched: now,
        size: bytes.length,
      },
      epoch,
    );
  }
  private async write(owner: string, entry: CacheEntry, epoch: number) {
    await this.serial(async () => {
      if (!this.isOwner(owner) || epoch !== this.generation || this.warning)
        return;
      try {
        await this.store.put(this.scope(owner), entry);
      } catch {
        this.warning = text(
          "could_not_save_the_cache_the_device_may_be_out_of__a1a395",
        );
      }
    });
  }
  async invalidate(owner: string, keepMedia = false) {
    if (!this.isOwner(owner)) return;
    this.generation++;
    await this.serial(async () => {
      if (this.isOwner(owner))
        try {
          await this.store.clear(this.scope(owner), true, keepMedia);
        } catch {
          this.warning = text(
            "cache_disabled_outdated_data_could_not_be_removed_7e6875",
          );
          try {
            await this.store.destroy();
          } catch {}
        }
    });
  }
  async clear() {
    this.viewed.clear();
    this.emit();
    this.owner = null;
    this.generation++;
    return this.serial(async () => {
      try {
        await this.store.clear();
        await this.store.destroy();
        this.warning = null;
        return true;
      } catch {
        try {
          await this.store.destroy();
          this.warning = null;
          return true;
        } catch {
          this.warning = text("could_not_clear_the_local_cache_f3332b");
          return false;
        }
      }
    });
  }
}
