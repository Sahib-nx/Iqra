import * as SecureStore from 'expo-secure-store';

import type { AiProviderId } from '@/features/ai/types';

const KEY_SLOTS: Readonly<Record<AiProviderId, string>> = {
  gemini: 'iqra.byok.gemini_api_key',
  nvidia: 'iqra.byok.nvidia_api_key',
};

const STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export interface SecureStorageBackend {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  deleteItem: (key: string) => Promise<void>;
}

const defaultBackend: SecureStorageBackend = {
  getItem: (key) => SecureStore.getItemAsync(key, STORE_OPTIONS),
  setItem: (key, value) => SecureStore.setItemAsync(key, value, STORE_OPTIONS),
  deleteItem: (key) => SecureStore.deleteItemAsync(key, STORE_OPTIONS),
};

export function validateApiKeyInput(raw: string): { valid: boolean; cleaned: string; error: string | null } {
  const cleaned = raw.trim();
  if (!cleaned) {
    return { valid: false, cleaned: '', error: 'API key cannot be empty.' };
  }
  if (/\s/.test(cleaned)) {
    return { valid: false, cleaned: '', error: 'API key must not contain spaces or line breaks.' };
  }
  if (cleaned.length < 12) {
    return { valid: false, cleaned: '', error: 'API key looks too short.' };
  }
  if (cleaned.length > 512) {
    return { valid: false, cleaned: '', error: 'API key exceeds maximum supported length.' };
  }
  return { valid: true, cleaned, error: null };
}

/**
 * Returns a non-sensitive masked preview (last 4 characters only) for UI display.
 * Never log or display the full key.
 */
export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 4) {
    return '••••';
  }
  return `••••${trimmed.slice(-4)}`;
}

export function createAiKeyStore(backend: SecureStorageBackend = defaultBackend) {
  return {
    async getKey(provider: AiProviderId): Promise<string | null> {
      const value = await backend.getItem(KEY_SLOTS[provider]);
      return value && value.trim().length > 0 ? value.trim() : null;
    },

    async hasKey(provider: AiProviderId): Promise<boolean> {
      const value = await this.getKey(provider);
      return value !== null;
    },

    async getMaskedPreview(provider: AiProviderId): Promise<string | null> {
      const value = await this.getKey(provider);
      return value ? maskApiKey(value) : null;
    },

    async setKey(provider: AiProviderId, rawKey: string): Promise<string> {
      const validation = validateApiKeyInput(rawKey);
      if (!validation.valid) {
        throw new Error(validation.error ?? 'Invalid API key.');
      }
      await backend.setItem(KEY_SLOTS[provider], validation.cleaned);
      return maskApiKey(validation.cleaned);
    },

    async deleteKey(provider: AiProviderId): Promise<void> {
      await backend.deleteItem(KEY_SLOTS[provider]);
    },
  };
}

export const aiKeyStore = createAiKeyStore();
