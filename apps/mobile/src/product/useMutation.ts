import { useEffect, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import {
  ProductApiFailure,
  type MutationIntent,
} from "../api/authenticated-client";
import { useAuthSession } from "../auth/AuthSessionProvider";
// An uncertain write is retried with the exact same payload and key, never silently repeated.
export function useMutation<T>(validate: (value: unknown) => value is T) {
  const auth = useAuthSession();
  const intent = useRef<MutationIntent | null>(null);
  const running = useRef(false),
    mayHaveCommitted = useRef(false),
    intentOwner = useRef<string | null>(auth.profile?.id || null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [uncertain, setUncertain] = useState(false);
  useEffect(() => {
    const next = auth.profile?.id || null;
    if (intentOwner.current !== next) {
      intent.current = null;
      mayHaveCommitted.current = false;
      intentOwner.current = next;
      setUncertain(false);
      setError(null);
    }
  }, [auth.profile?.id]);
  async function save(
    method: MutationIntent["method"],
    path: string,
    body?: unknown,
  ): Promise<T | null> {
    if (running.current || !auth.api || !auth.profile) return null;
    if (auth.status !== "signed-in") {
      setError("OFFLINE");
      return null;
    }
    if (intentOwner.current !== auth.profile.id) {
      intent.current = null;
      mayHaveCommitted.current = false;
      intentOwner.current = auth.profile.id;
    }
    const operationOwner = auth.profile.id;
    running.current = true;
    setBusy(true);
    setError(null);
    intent.current ||= {
      method,
      path,
      body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)),
      key: randomUUID(),
    };
    try {
      const result = await auth.api.request(
        auth.profile.id,
        intent.current.path,
        validate,
        intent.current,
      );
      if (intentOwner.current !== operationOwner) return null;
      intent.current = null;
      mayHaveCommitted.current = false;
      setUncertain(false);
      return result;
    } catch (e) {
      if (intentOwner.current !== operationOwner) return null;
      const failure =
        e instanceof ProductApiFailure
          ? e
          : new ProductApiFailure("SERVER", true);
      setError(failure.code);
      // A later offline/rejected retry cannot prove the original request failed.
      // Keep its exact body/key until a receipt confirms the outcome.
      mayHaveCommitted.current ||= failure.uncertain;
      setUncertain(mayHaveCommitted.current);
      if (!mayHaveCommitted.current) intent.current = null;
      return null;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return {
    save,
    busy,
    error,
    uncertain,
    locked: busy || uncertain || auth.status !== "signed-in",
  };
}
