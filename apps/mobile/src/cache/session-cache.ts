import { isProfile, type ProductProfile } from "../auth/session-api";
import type { AuthStorage } from "../auth/storage-types";
import type { OwnerCache } from "./owner-cache";
export interface SessionCache {
  remember(token: string, profile: ProductProfile): Promise<void>;
  restore(token: string | null): Promise<ProductProfile | null>;
  clear(): Promise<boolean>;
}
// Decoding is only for comparing against a *previously server-verified* binding.
// It never authorizes an API request or a new account.
function identity(token: string) {
  try {
    const encoded = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const p = JSON.parse(
      atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=")),
    );
    return typeof p.iss === "string" && typeof p.sub === "string"
      ? JSON.stringify([p.iss, p.sub])
      : null;
  } catch {
    return null;
  }
}
export class VerifiedSessionCache implements SessionCache {
  private revision = 0;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private cache: OwnerCache,
    private storage: AuthStorage,
    private key: string,
    private clearOwner: (owner: string) => Promise<void> = async () => {},
  ) {}
  private serial<T>(fn: () => Promise<T>) {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => {});
    return p;
  }
  remember(token: string, profile: ProductProfile) {
    const revision = this.revision,
      subject = identity(token);
    return this.serial(async () => {
      if (revision !== this.revision) return;
      await this.cache.activate(profile.id);
      await this.cache.put(profile.id, "/me", profile);
      this.cache.showFresh("/me");
      if (!subject || revision !== this.revision) return;
      try {
        await this.storage.setItem(
          this.key,
          JSON.stringify({ owner: profile.id, subject }),
        );
      } catch {
        /* Cache is optional. */
      }
    });
  }
  restore(token: string | null) {
    const revision = this.revision;
    return this.serial(async () => {
      try {
        const raw = await this.storage.getItem(this.key);
        if (!raw || raw.length > 4096 || revision !== this.revision)
          return null;
        const binding = JSON.parse(raw);
        if (
          typeof binding.owner !== "string" ||
          typeof binding.subject !== "string" ||
          (token && identity(token) !== binding.subject)
        )
          return null;
        await this.cache.activate(binding.owner);
        const cached = await this.cache.get(binding.owner, "/me", isProfile);
        if (
          revision === this.revision &&
          cached &&
          cached.value.id === binding.owner
        ) {
          this.cache.showCached("/me", cached.savedAt);
          return cached.value;
        }
        return null;
      } catch {
        return null;
      }
    });
  }
  clear() {
    this.revision++;
    // Block reads/writes immediately, before any queued secure-store work finishes.
    const cleared = this.cache.clear();
    return this.serial(async () => {
      let bindingCleared = false,
        ownerCleared = true;
      try {
        const raw = await this.storage.getItem(this.key);
        const owner = raw ? JSON.parse(raw).owner : null;
        if (typeof owner === "string") await this.clearOwner(owner);
      } catch {
        ownerCleared = false;
      }
      try {
        await this.storage.removeItem(this.key);
        bindingCleared = true;
      } catch {}
      return (await cleared) && bindingCleared && ownerCleared;
    });
  }
}
