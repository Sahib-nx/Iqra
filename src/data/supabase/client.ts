import { AppState } from 'react-native';
import 'react-native-url-polyfill/auto';
import { createClient, type AuthChangeEvent, type Session, type SupabaseClient } from '@supabase/supabase-js';

import { secureSessionStorage } from './secureSessionStorage';

/**
 * Supabase client boundary.
 *
 * - Remote sync remains DISABLED until EXPO_PUBLIC_SUPABASE_URL and
 *   EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are configured with real project values.
 * - Authenticated sessions persist across app restarts in hardware-backed
 *   `expo-secure-store` (chunked safely beneath Android Keystore's 2048-byte limit).
 * - Token refresh runs automatically whenever the app is active and pauses cleanly
 *   when backgrounded — never imposing any arbitrary client-side session expiry.
 * - Reading, library, bookmarks, highlights, notes, and progress ALWAYS work
 *   offline in local-only guest mode without authentication.
 */

export interface SupabaseStatus {
  configured: boolean;
  reason: string | null;
}

function readSupabaseConfig(): { url: string; key: string } | null {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';

  if (!url || !key) {
    return null;
  }
  if (url.includes('YOUR_PROJECT_REF') || key.includes('YOUR_SUPABASE_PUBLISHABLE_KEY')) {
    return null;
  }
  if (!url.startsWith('https://')) {
    return null;
  }
  return { url, key };
}

export function getSupabaseStatus(): SupabaseStatus {
  const cfg = readSupabaseConfig();
  if (!cfg) {
    return {
      configured: false,
      reason: 'Remote sync disabled — using local-only guest mode.',
    };
  }
  return { configured: true, reason: null };
}

let cachedClient: SupabaseClient | null = null;
let appStateListenerAttached = false;
let lastObservedAuthUserId: string | null = null;
let authCacheClearHook: (() => Promise<void>) | null = null;

/**
 * Registers an optional local cache-clear hook invoked automatically whenever
 * the Supabase session signs out or switches to a different user ID.
 */
export function registerAuthCacheClearHook(hook: (() => Promise<void>) | null): void {
  authCacheClearHook = hook;
}

function notifyAuthCacheChange(event: AuthChangeEvent, session: Session | null): void {
  const nextUserId = session?.user?.id?.trim() || null;
  const switchedAccount =
    lastObservedAuthUserId !== null &&
    nextUserId !== null &&
    lastObservedAuthUserId !== nextUserId;
  const signedOut = event === 'SIGNED_OUT' || (lastObservedAuthUserId !== null && nextUserId === null);
  lastObservedAuthUserId = nextUserId;

  if ((signedOut || switchedAccount) && authCacheClearHook) {
    void authCacheClearHook().catch(() => {});
  }
}

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = readSupabaseConfig();
  if (!cfg) {
    return null;
  }
  if (cachedClient) {
    return cachedClient;
  }

  cachedClient = createClient(cfg.url, cfg.key, {
    auth: {
      storage: secureSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });

  // Start auto-refresh immediately on cold launch when already foregrounded.
  if (AppState.currentState === 'active') {
    void cachedClient.auth.startAutoRefresh();
  }

  // Clear local account-scoped explanation caches automatically on sign-out or account switch
  // (including remote session revocation or token replacement).
  if (typeof cachedClient.auth?.onAuthStateChange === 'function') {
    cachedClient.auth.onAuthStateChange((event, session) => {
      notifyAuthCacheChange(event, session);
    });
  }

  if (!appStateListenerAttached) {
    appStateListenerAttached = true;
    AppState.addEventListener('change', (state) => {
      if (!cachedClient) {
        return;
      }
      if (state === 'active') {
        void cachedClient.auth.startAutoRefresh();
      } else {
        void cachedClient.auth.stopAutoRefresh();
      }
    });
  }

  return cachedClient;
}

/**
 * Restores any persisted Supabase session during app startup without clearing
 * tokens on transient offline/network errors.
 */
export async function hydrateAuthSession(): Promise<Session | null> {
  const client = getSupabaseClient();
  if (!client) {
    return null;
  }
  try {
    const { data } = await client.auth.getSession();
    return data.session ?? null;
  } catch {
    return null;
  }
}

export function subscribeToAuthState(
  listener: (event: AuthChangeEvent, session: Session | null) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) {
    return () => {};
  }
  const { data } = client.auth.onAuthStateChange((event, session) => {
    listener(event, session);
  });
  return () => {
    data.subscription.unsubscribe();
  };
}

/**
 * Test helper: resets singleton client to simulate a cold app restart.
 */
export function __resetSupabaseClientForTests(): void {
  cachedClient = null;
  lastObservedAuthUserId = null;
}
