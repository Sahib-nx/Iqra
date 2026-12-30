import { AppState } from 'react-native';
import 'react-native-url-polyfill/auto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase client boundary (Phase 1).
 *
 * Remote sync remains DISABLED until EXPO_PUBLIC_SUPABASE_URL and
 * EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are configured with real project values.
 * Reading, library, bookmarks, highlights, notes, and progress ALWAYS work
 * offline in local-only guest mode without authentication.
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
      // Phase 1 keeps guest mode strictly local until remote Supabase is configured.
      // When enabling remote auth persistence on native, import 'expo-sqlite/localStorage/install'
      // and pass storage: localStorage.
      autoRefreshToken: true,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });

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
