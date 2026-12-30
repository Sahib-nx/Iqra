import {
  createAiKeyStore,
  maskApiKey,
  validateApiKeyInput,
  type SecureStorageBackend,
} from '@/services/aiKeyStore';
import { redactString } from '@/core/logger';

function createMemoryBackend(): SecureStorageBackend & { dump: () => Record<string, string> } {
  const store = new Map<string, string>();
  return {
    async getItem(key) {
      return store.get(key) ?? null;
    },
    async setItem(key, value) {
      store.set(key, value);
    },
    async deleteItem(key) {
      store.delete(key);
    },
    dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

describe('Phase 2 BYOK key store (SecureStore isolation)', () => {
  it('stores, masks, replaces, and deletes provider keys separately', async () => {
    const backend = createMemoryBackend();
    const keyStore = createAiKeyStore(backend);

    expect(await keyStore.hasKey('gemini')).toBe(false);
    expect(await keyStore.getMaskedPreview('gemini')).toBeNull();

    const geminiPreview = await keyStore.setKey('gemini', 'AIzaSyFakeKeyForUnitTestsOnly1234');
    expect(geminiPreview).toBe('••••1234');
    expect(await keyStore.hasKey('gemini')).toBe(true);
    expect(await keyStore.hasKey('nvidia')).toBe(false);

    // NVIDIA key stored independently
    const nvidiaPreview = await keyStore.setKey('nvidia', 'nvapi-FakeNvidiaKeyForTesting5678');
    expect(nvidiaPreview).toBe('••••5678');
    expect(await keyStore.getMaskedPreview('nvidia')).toBe('••••5678');

    // Replace Gemini key
    const replaced = await keyStore.setKey('gemini', 'AIzaSyReplacementKeyForTests9999');
    expect(replaced).toBe('••••9999');
    expect(await keyStore.getKey('gemini')).toBe('AIzaSyReplacementKeyForTests9999');

    // Delete only Gemini key
    await keyStore.deleteKey('gemini');
    expect(await keyStore.hasKey('gemini')).toBe(false);
    expect(await keyStore.hasKey('nvidia')).toBe(true);
  });

  it('rejects empty, whitespace, and suspiciously short keys without echoing input', async () => {
    const backend = createMemoryBackend();
    const keyStore = createAiKeyStore(backend);

    expect(validateApiKeyInput('   ').valid).toBe(false);
    expect(validateApiKeyInput('AIza has space 1234').valid).toBe(false);
    expect(validateApiKeyInput('short').valid).toBe(false);

    await expect(keyStore.setKey('gemini', 'bad key value')).rejects.toThrow(/spaces/i);
    expect(Object.keys(backend.dump())).toHaveLength(0);
  });

  it('masks keys cleanly and redacts known key patterns from strings', () => {
    expect(maskApiKey('AIzaSySecretValueABCD')).toBe('••••ABCD');
    expect(maskApiKey('abc')).toBe('••••');

    const leaked = 'Error using AIzaSyABCDEFGH1234567890XYZ and nvapi-ABCDEFGH1234567890';
    const safe = redactString(leaked);
    expect(safe).not.toContain('AIzaSyABCDEFGH');
    expect(safe).not.toContain('nvapi-ABCDEFGH');
    expect(safe).toContain('[REDACTED]');
  });
});
