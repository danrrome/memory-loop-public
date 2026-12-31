import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { createMediaResource, type MediaResource } from "./media-resource";
import type { AssetNode } from "./types";
export function usePrivateAsset(asset: AssetNode, preview?: Uint8Array) {
  const { api, profile, refreshEpoch } = useAuthSession(),
    owner = profile?.id;
  const [uri, setUri] = useState<string | null>(null),
    [error, setError] = useState(false),
    [loading, setLoading] = useState(false);
  const revision = useRef(0),
    request = useRef<AbortController | null>(null),
    resource = useRef<MediaResource | null>(null);
  const load = useCallback(async () => {
    const current = ++revision.current;
    request.current?.abort();
    const pending = new AbortController();
    request.current = pending;
    resource.current?.dispose();
    resource.current = null;
    setUri(null);
    setError(false);
    setLoading(true);
    try {
      if (!api || !owner) throw Error();
      const bytes = preview ?? await api.download(owner, asset, pending.signal);
      if (
        current !== revision.current ||
        (api.cache && !api.cache.isOwner(owner))
      )
        return;
      const media = await createMediaResource(bytes, asset.mime_type);
      if (
        current !== revision.current ||
        (api.cache && !api.cache.isOwner(owner))
      ) {
        media.dispose();
        return;
      }
      resource.current = media;
      setUri(media.uri);
    } catch {
      if (current === revision.current) setError(true);
    } finally {
      if (current === revision.current) setLoading(false);
    }
  }, [api, owner, asset.asset_id, asset.mime_type, refreshEpoch, preview]);
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        revision.current++;
        request.current?.abort();
        resource.current?.dispose();
        resource.current = null;
        setUri(null);
      };
    }, [load]),
  );
  return { uri, error, loading, retry: load };
}
