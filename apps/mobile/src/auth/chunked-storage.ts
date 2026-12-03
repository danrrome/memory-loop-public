export type SecureKeyValueStore = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: unknown): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

type Manifest = { version: 1; generation: string; chunks: number; characters: number; bytes: number };
type Options = {
  prefix?: string;
  chunkBytes?: number;
  maxBytes?: number;
  writeOptions?: unknown;
};

const utf8Bytes = (value: string) => {
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0)!;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
};

function splitUtf8(value: string, maxBytes: number): string[] {
  const chunks: string[] = [];
  let current = '';
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0)!;
    const size = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
    if (current && bytes + size > maxBytes) {
      chunks.push(current); current = ''; bytes = 0;
    }
    current += character; bytes += size;
  }
  if (current || chunks.length === 0) chunks.push(current);
  return chunks;
}

function stableKey(key: string) {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) hash = Math.imul(hash ^ key.charCodeAt(index), 16777619);
  const readable = key.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 36) || 'session';
  return `${readable}-${(hash >>> 0).toString(36)}`;
}

function readManifest(value: string | null, maxChunks: number, maxBytes: number): Manifest | null {
  if (!value) return null;
  try {
    const manifest = JSON.parse(value) as Partial<Manifest>;
    if (manifest.version !== 1 || typeof manifest.generation !== 'string' ||
        !/^[a-z0-9-]{1,48}$/.test(manifest.generation) ||
        !Number.isInteger(manifest.chunks) || Number(manifest.chunks) < 1 || Number(manifest.chunks) > maxChunks ||
        !Number.isInteger(manifest.characters) || Number(manifest.characters) < 0 ||
        !Number.isInteger(manifest.bytes) || Number(manifest.bytes) < 0 || Number(manifest.bytes) > maxBytes) return null;
    return manifest as Manifest;
  } catch { return null; }
}

/**
 * Supabase sessions can be larger than older iOS Keychain item limits. The manifest
 * switches generations only after every small encrypted chunk has been written.
 */
export function createChunkedSessionStorage(store: SecureKeyValueStore, options: Options = {}) {
  const prefix = options.prefix || 'memory-loop-auth-v1';
  const chunkBytes = options.chunkBytes || 1400;
  const maxBytes = options.maxBytes || 89_600;
  const maxChunks = Math.ceil(maxBytes / chunkBytes) + 1;
  const queues = new Map<string, Promise<void>>();
  let generationCounter = 0;

  const serialize = <T>(key: string, action: () => Promise<T>): Promise<T> => {
    const previous = queues.get(key) || Promise.resolve();
    const operation = previous.catch(() => {}).then(action);
    const tail = operation.then(() => {}, () => {});
    queues.set(key, tail);
    return operation.finally(() => { if (queues.get(key) === tail) queues.delete(key); });
  };
  const baseKey = (key: string) => `${prefix}-${stableKey(key)}`;
  const manifestKey = (base: string) => `${base}-meta`;
  const chunkKey = (base: string, generation: string, index: number) => `${base}-${generation}-chunk-${index}`;
  const removeGeneration = async (base: string, manifest: Manifest | null) => {
    if (!manifest) return;
    await Promise.all(Array.from({ length: manifest.chunks }, (_, index) =>
      store.deleteItemAsync(chunkKey(base, manifest.generation, index)).catch(() => {})));
  };

  return {
    getItem(key: string): Promise<string | null> {
      return serialize(key, async () => {
        const base = baseKey(key);
        const metaKey = manifestKey(base);
        const rawManifest = await store.getItemAsync(metaKey);
        const manifest = readManifest(rawManifest, maxChunks, maxBytes);
        if (!manifest) {
          if (rawManifest) await store.deleteItemAsync(metaKey).catch(() => {});
          return null;
        }
        const parts = await Promise.all(Array.from({ length: manifest.chunks }, (_, index) =>
          store.getItemAsync(chunkKey(base, manifest.generation, index))));
        if (parts.some(part => part === null)) {
          await store.deleteItemAsync(metaKey).catch(() => {});
          await removeGeneration(base, manifest);
          return null;
        }
        const value = (parts as string[]).join('');
        if (value.length !== manifest.characters || utf8Bytes(value) !== manifest.bytes) {
          await store.deleteItemAsync(metaKey).catch(() => {});
          await removeGeneration(base, manifest);
          return null;
        }
        return value;
      });
    },

    setItem(key: string, value: string): Promise<void> {
      return serialize(key, async () => {
        if (typeof value !== 'string' || utf8Bytes(value) > maxBytes) throw new Error('Secure session is too large.');
        const base = baseKey(key);
        const metaKey = manifestKey(base);
        const oldManifest = readManifest(await store.getItemAsync(metaKey), maxChunks, maxBytes);
        const generation = `${Date.now().toString(36)}-${(++generationCounter).toString(36)}`;
        const chunks = splitUtf8(value, chunkBytes);
        const written: string[] = [];
        try {
          for (let index = 0; index < chunks.length; index += 1) {
            const target = chunkKey(base, generation, index);
            await store.setItemAsync(target, chunks[index], options.writeOptions);
            written.push(target);
          }
          const manifest: Manifest = {
            version: 1, generation, chunks: chunks.length,
            characters: value.length, bytes: utf8Bytes(value),
          };
          await store.setItemAsync(metaKey, JSON.stringify(manifest), options.writeOptions);
        } catch (error) {
          await Promise.all(written.map(target => store.deleteItemAsync(target).catch(() => {})));
          throw error;
        }
        await removeGeneration(base, oldManifest);
      });
    },

    removeItem(key: string): Promise<void> {
      return serialize(key, async () => {
        const base = baseKey(key);
        const metaKey = manifestKey(base);
        const oldManifest = readManifest(await store.getItemAsync(metaKey), maxChunks, maxBytes);
        await store.deleteItemAsync(metaKey);
        await removeGeneration(base, oldManifest);
      });
    },
  };
}
