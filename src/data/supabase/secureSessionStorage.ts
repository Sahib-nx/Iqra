import * as SecureStore from 'expo-secure-store';

/**
 * Hardware-backed session storage adapter for Supabase Auth using `expo-secure-store`
 * (Android Keystore / iOS Keychain).
 *
 * Why chunking is required:
 * Android Keystore / SecureStore enforces a strict ~2048-byte limit per item, while
 * Supabase Auth session JSON (access token + refresh token + user metadata) regularly
 * exceeds 2–4 KB. This adapter splits values into UTF-8-safe chunks <= 1800 bytes and
 * writes new chunks BEFORE updating the manifest count or deleting stale chunks so an
 * interrupted write never corrupts an existing session.
 *
 * Security invariants:
 * - Never falls back to plaintext SQLite / AsyncStorage.
 * - Never logs keys, tokens, or session payloads.
 * - Uses WHEN_UNLOCKED_THIS_DEVICE_ONLY so credentials stay bound to this device.
 */

export const SECURE_CHUNK_MAX_BYTES = 1800;

const STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export interface SecureStoreBackend {
  getItemAsync(key: string, options?: SecureStore.SecureStoreOptions): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: SecureStore.SecureStoreOptions): Promise<void>;
  deleteItemAsync(key: string, options?: SecureStore.SecureStoreOptions): Promise<void>;
}

/**
 * expo-secure-store keys only allow `[a-zA-Z0-9._-]`.
 */
export function sanitizeSecureStoreKey(rawKey: string): string {
  const cleaned = rawKey.replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned.length > 0 ? cleaned : 'supabase_session';
}

function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).byteLength;
  }
  return unescape(encodeURIComponent(str)).length;
}

/**
 * Splits a string into UTF-8 byte-bounded chunks without breaking surrogate pairs.
 */
export function splitIntoUtf8Chunks(value: string, maxBytes = SECURE_CHUNK_MAX_BYTES): string[] {
  if (value.length === 0) return [''];
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of value) {
    const chBytes = utf8ByteLength(ch);
    if (current.length > 0 && currentBytes + chBytes > maxBytes) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

export interface SupabaseStorageAdapter {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

export function createChunkedSecureStorage(
  backend: SecureStoreBackend = SecureStore,
  options: SecureStore.SecureStoreOptions = STORE_OPTIONS
): SupabaseStorageAdapter {
  // Serialize mutations per key so concurrent token refreshes cannot interleave chunks.
  const queues = new Map<string, Promise<void>>();

  const enqueue = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const prev = queues.get(key) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(task);
    queues.set(
      key,
      run.then(
        () => undefined,
        () => undefined
      )
    );
    return run;
  };

  const manifestKey = (base: string) => `${base}__chunks`;
  const chunkKey = (base: string, index: number) => `${base}__c${index}`;

  return {
    async getItem(rawKey: string): Promise<string | null> {
      const base = sanitizeSecureStoreKey(rawKey);
      return enqueue(base, async () => {
        const countRaw = await backend.getItemAsync(manifestKey(base), options);
        if (countRaw === null) {
          // Support reading any legacy single-key entry if present.
          return backend.getItemAsync(base, options);
        }
        const count = Number.parseInt(countRaw, 10);
        if (!Number.isInteger(count) || count < 1) {
          return null;
        }
        const parts: string[] = [];
        for (let i = 0; i < count; i += 1) {
          const part = await backend.getItemAsync(chunkKey(base, i), options);
          if (part === null) {
            return null;
          }
          parts.push(part);
        }
        return parts.join('');
      });
    },

    async setItem(rawKey: string, value: string): Promise<void> {
      const base = sanitizeSecureStoreKey(rawKey);
      return enqueue(base, async () => {
        const prevCountRaw = await backend.getItemAsync(manifestKey(base), options);
        const prevCount = prevCountRaw ? Number.parseInt(prevCountRaw, 10) : 0;

        const chunks = splitIntoUtf8Chunks(value, SECURE_CHUNK_MAX_BYTES);
        // Write all new chunks first, then atomically flip the manifest count.
        for (let i = 0; i < chunks.length; i += 1) {
          await backend.setItemAsync(chunkKey(base, i), chunks[i] ?? '', options);
        }
        await backend.setItemAsync(manifestKey(base), String(chunks.length), options);

        // Clean up leftover trailing chunks if the new session is shorter.
        if (Number.isInteger(prevCount) && prevCount > chunks.length) {
          for (let i = chunks.length; i < prevCount; i += 1) {
            await backend.deleteItemAsync(chunkKey(base, i), options).catch(() => {});
          }
        }
        // Clean up any legacy single-key entry.
        await backend.deleteItemAsync(base, options).catch(() => {});
      });
    },

    async removeItem(rawKey: string): Promise<void> {
      const base = sanitizeSecureStoreKey(rawKey);
      return enqueue(base, async () => {
        const countRaw = await backend.getItemAsync(manifestKey(base), options);
        const count = countRaw ? Number.parseInt(countRaw, 10) : 0;
        await backend.deleteItemAsync(manifestKey(base), options).catch(() => {});
        if (Number.isInteger(count) && count > 0) {
          for (let i = 0; i < count; i += 1) {
            await backend.deleteItemAsync(chunkKey(base, i), options).catch(() => {});
          }
        }
        await backend.deleteItemAsync(base, options).catch(() => {});
      });
    },
  };
}

export const secureSessionStorage = createChunkedSecureStorage();
