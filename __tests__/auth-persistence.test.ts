import { AppState } from 'react-native';

import {
  createChunkedSecureStorage,
  sanitizeSecureStoreKey,
  SECURE_CHUNK_MAX_BYTES,
  splitIntoUtf8Chunks,
  type SecureStoreBackend,
} from '@/data/supabase/secureSessionStorage';
import {
  __resetSupabaseClientForTests,
  getSupabaseClient,
  hydrateAuthSession,
} from '@/data/supabase/client';
import {
  getCurrentAuthUser,
  isInvalidSessionError,
  signOutAccount,
} from '@/features/rooms/roomsService';

const mockCreateClient = jest.fn();
const mockSecureMap = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 2,
  getItemAsync: jest.fn(async (key: string) => mockSecureMap.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    if (Buffer.byteLength(value, 'utf8') > 2048) {
      throw new Error('Value exceeds SecureStore 2048-byte limit');
    }
    mockSecureMap.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockSecureMap.delete(key);
  }),
}));

jest.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => mockCreateClient(...args),
}));

function makeInMemoryBackend(): { map: Map<string, string>; backend: SecureStoreBackend } {
  const map = new Map<string, string>();
  return {
    map,
    backend: {
      getItemAsync: async (key) => map.get(key) ?? null,
      setItemAsync: async (key, value) => {
        if (Buffer.byteLength(value, 'utf8') > 2048) {
          throw new Error(`Chunk exceeded 2048 bytes (${Buffer.byteLength(value, 'utf8')})`);
        }
        map.set(key, value);
      },
      deleteItemAsync: async (key) => {
        map.delete(key);
      },
    },
  };
}

describe('Auth Persistence & Hardware-Backed Session Storage', () => {
  const origUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const origKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const origAppState = AppState.currentState;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSecureMap.clear();
    __resetSupabaseClientForTests();
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://test-project.supabase.co';
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test_key';
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  });

  afterAll(() => {
    process.env.EXPO_PUBLIC_SUPABASE_URL = origUrl;
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = origKey;
    Object.defineProperty(AppState, 'currentState', { value: origAppState, configurable: true });
  });

  it('sanitizes SecureStore keys and chunks multi-KB UTF-8 sessions under 2048 bytes', async () => {
    expect(sanitizeSecureStoreKey('sb-abc:auth/token@1')).toBe('sb-abc_auth_token_1');

    const { map, backend } = makeInMemoryBackend();
    const storage = createChunkedSecureStorage(backend);

    const largeSession = JSON.stringify({
      access_token: 'eyJhbGciOiJIUzI1NiJ9.' + 'a'.repeat(2400),
      refresh_token: 'rt_' + 'b'.repeat(900),
      user: {
        id: 'user-123',
        email: 'reader@example.com',
        user_metadata: { name: 'اقرأ قاری 📚', note: 'ع'.repeat(400) },
      },
    });

    const chunks = splitIntoUtf8Chunks(largeSession, SECURE_CHUNK_MAX_BYTES);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(Buffer.byteLength(c, 'utf8')).toBeLessThanOrEqual(SECURE_CHUNK_MAX_BYTES);
    }

    await storage.setItem('sb-test-auth-token', largeSession);
    expect(await storage.getItem('sb-test-auth-token')).toBe(largeSession);

    // Shrinking write cleans up trailing obsolete chunks.
    const smallSession = JSON.stringify({ access_token: 'short', refresh_token: 'rt_short' });
    await storage.setItem('sb-test-auth-token', smallSession);
    expect(await storage.getItem('sb-test-auth-token')).toBe(smallSession);
    expect(map.get('sb-test-auth-token__chunks')).toBe('1');
    expect(map.has('sb-test-auth-token__c1')).toBe(false);

    // Explicit removal clears manifest and all chunk keys.
    await storage.removeItem('sb-test-auth-token');
    expect(await storage.getItem('sb-test-auth-token')).toBeNull();
    expect(map.size).toBe(0);
  });

  it('configures Supabase with persistSession: true, autoRefreshToken: true, and chunked SecureStore', () => {
    const startAutoRefresh = jest.fn(async () => undefined);
    const stopAutoRefresh = jest.fn(async () => undefined);
    mockCreateClient.mockReturnValueOnce({
      auth: {
        startAutoRefresh,
        stopAutoRefresh,
        getSession: jest.fn(async () => ({ data: { session: null }, error: null })),
      },
    });

    const client = getSupabaseClient();
    expect(client).not.toBeNull();
    expect(mockCreateClient).toHaveBeenCalledTimes(1);

    const options = mockCreateClient.mock.calls[0]?.[2] as {
      auth: {
        persistSession: boolean;
        autoRefreshToken: boolean;
        detectSessionInUrl: boolean;
        storage?: { getItem: unknown; setItem: unknown; removeItem: unknown };
      };
    };
    expect(options.auth.persistSession).toBe(true);
    expect(options.auth.autoRefreshToken).toBe(true);
    expect(options.auth.detectSessionInUrl).toBe(false);
    expect(typeof options.auth.storage?.getItem).toBe('function');
    expect(typeof options.auth.storage?.setItem).toBe('function');
    expect(typeof options.auth.storage?.removeItem).toBe('function');

    // Starts auto-refresh immediately on foreground cold launch.
    expect(startAutoRefresh).toHaveBeenCalledTimes(1);
  });

  it('restores persisted session on cold restart and offline reopen via getSession(), without calling network getUser()', async () => {
    const persistedSession = {
      access_token: 'tok-persisted',
      refresh_token: 'rt-persisted',
      user: { id: 'user-a', email: 'a@example.com' },
    };
    const mockGetUser = jest.fn(async () => {
      throw new Error('Network request failed');
    });
    const mockGetSession = jest.fn(async () => ({
      data: { session: persistedSession },
      error: null,
    }));
    const mockSignOut = jest.fn(async () => ({ error: null }));

    mockCreateClient.mockReturnValueOnce({
      auth: {
        startAutoRefresh: jest.fn(async () => undefined),
        stopAutoRefresh: jest.fn(async () => undefined),
        getSession: mockGetSession,
        getUser: mockGetUser,
        signOut: mockSignOut,
      },
    });

    const restored = await hydrateAuthSession();
    expect(restored?.user.id).toBe('user-a');

    const user = await getCurrentAuthUser();
    expect(user).toEqual({ id: 'user-a', email: 'a@example.com' });
    expect(mockGetUser).not.toHaveBeenCalled();

    // Explicit sign-out delegates cleanly to supabase.auth.signOut().
    await signOutAccount();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  it('distinguishes genuinely invalid/revoked refresh tokens from transient network errors', () => {
    expect(isInvalidSessionError('Invalid Refresh Token: Refresh Token Not Found')).toBe(true);
    expect(isInvalidSessionError('JWT expired')).toBe(true);
    expect(isInvalidSessionError('invalid_grant')).toBe(true);
    expect(isInvalidSessionError('Network request failed')).toBe(false);
    expect(isInvalidSessionError('Fetch timeout')).toBe(false);
  });
});
