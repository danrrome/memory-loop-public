const resources = new Set<string>();
export async function clearMediaResources() {
  for (const uri of resources) URL.revokeObjectURL(uri);
  resources.clear();
}
export type MediaResource = { uri: string; dispose: () => void };
export async function createMediaResource(
  bytes: Uint8Array,
  mime: string,
): Promise<MediaResource> {
  const uri = URL.createObjectURL(
    new Blob([new Uint8Array(bytes).buffer], { type: mime }),
  );
  resources.add(uri);
  return {
    uri,
    dispose: () => {
      resources.delete(uri);
      URL.revokeObjectURL(uri);
    },
  };
}
