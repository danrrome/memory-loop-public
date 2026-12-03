import type { AuthStorage } from "../auth/storage-types";
import {
  isPending,
  type PendingReview,
  type PendingStore,
} from "./review-action";

/** An unresolved typing review includes its input for an exact retry. No full
 * card, media, or auth credentials; the owner-scoped action is cleared on receipt. */
export function createPendingStorage(
  storage: AuthStorage,
  namespace: string,
): PendingStore {
  const queues = new Map<string, Promise<void>>();
  const key = (owner: string) => `${namespace}|review-v1|${owner}`;
  const serial = <T>(owner: string, action: () => Promise<T>): Promise<T> => {
    const operation = (queues.get(owner) || Promise.resolve())
      .catch(() => {})
      .then(action);
    const tail = operation.then(
      () => {},
      () => {},
    );
    queues.set(owner, tail);
    return operation.finally(() => {
      if (queues.get(owner) === tail) queues.delete(owner);
    });
  };
  const read = async (owner: string): Promise<PendingReview | null> => {
    const raw = await storage.getItem(key(owner));
    if (raw === null) return null;
    if (raw.length > 4096) throw Error("Invalid pending action");
    const p: unknown = JSON.parse(raw);
    if (!isPending(p, owner)) throw Error("Invalid pending action");
    return p;
  };
  return {
    read: (owner) => serial(owner, () => read(owner)),
    write: (value) =>
      serial(value.owner, async () => {
        if (!isPending(value, value.owner))
          throw Error("Invalid pending action");
        const existing = await read(value.owner);
        if (existing && JSON.stringify(existing) !== JSON.stringify(value))
          throw Error("Another review is unresolved");
        await storage.setItem(key(value.owner), JSON.stringify(value));
      }),
    clear: (owner, id) =>
      serial(owner, async () => {
        if (id && (await read(owner))?.body.review_id !== id) return;
        await storage.removeItem(key(owner));
      }),
  };
}
