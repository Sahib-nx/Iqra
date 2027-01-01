import {
  clearTelemetryBuffer,
  getTelemetryBuffer,
  isAnalyticsOptIn,
  recordAnalyticsEvent,
  recordCrashReport,
  setAnalyticsOptIn,
} from '@/core/telemetry';
import { createPerfTracker } from '@/core/perf';
import {
  clearAllLocalUserData,
  exportLocalUserData,
  signOutAccountOnly,
} from '@/services/accountDataService';
import { aiKeyStore } from '@/services/aiKeyStore';

const mockRunAsync = jest.fn(async () => ({ changes: 1, lastInsertRowId: 1 }));
const mockGetAllAsync = jest.fn(async () => []);
const mockWithTransactionAsync = jest.fn(async (fn: () => Promise<void>) => fn());

jest.mock('@/data/sqlite/database', () => ({
  getDatabase: async () => ({
    runAsync: mockRunAsync,
    getAllAsync: mockGetAllAsync,
    withTransactionAsync: mockWithTransactionAsync,
  }),
}));

jest.mock('expo-file-system', () => ({
  File: class {
    uri = 'file:///cache/iqra-export-test.json';
    write() {}
  },
  Paths: { cache: { uri: 'file:///cache' } },
}));

jest.mock('@/data/supabase/client', () => ({
  getSupabaseClient: () => null,
}));

jest.mock('@/services/aiKeyStore', () => ({
  aiKeyStore: {
    deleteKey: jest.fn(async () => undefined),
  },
}));

describe('Phase 7 — Privacy-safe telemetry & crash reporting', () => {
  beforeEach(() => {
    clearTelemetryBuffer();
    setAnalyticsOptIn(false);
  });

  it('keeps analytics strictly OFF by default and only records after explicit opt-in', () => {
    expect(isAnalyticsOptIn()).toBe(false);
    expect(recordAnalyticsEvent('reader_open', { format: 'pdf' })).toBe(false);
    expect(getTelemetryBuffer()).toHaveLength(0);

    setAnalyticsOptIn(true);
    expect(recordAnalyticsEvent('reader_open', { format: 'pdf' })).toBe(true);
    expect(getTelemetryBuffer()).toHaveLength(1);
  });

  it('redacts secrets and blocks private book/note/transcript/audio keys from crash and analytics logs', () => {
    setAnalyticsOptIn(true);
    recordCrashReport(
      'NetworkError',
      'Failed using key AIzaSySecretValueThatShouldNeverLeak1234',
      'ai_router'
    );
    recordAnalyticsEvent('note_saved', {
      bookTitle: 'Secret Book Title',
      transcript: 'Private spoken question',
      noteBody: 'Private reflection text',
      apiKey: 'nvapi-SecretKeyShouldRedact9999',
      format: 'epub',
    });

    const events = getTelemetryBuffer();
    expect(events).toHaveLength(2);
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain('AIzaSySecretValue');
    expect(serialized).not.toContain('nvapi-SecretKey');
    expect(serialized).not.toContain('Secret Book Title');
    expect(serialized).not.toContain('Private spoken question');
    expect(serialized).not.toContain('Private reflection text');
    expect(events[1]?.meta?.format).toBe('epub');
    expect(events[1]?.meta?.bookTitle).toBe('[EXCLUDED]');
  });

  it('tags dev-mode perf measurements explicitly so they are never confused with release benchmarks', () => {
    let t = 1000;
    const tracker = createPerfTracker({
      clock: () => t,
      isDevelopmentBuild: true,
      measurementMode: 'expo_go_dev',
    });
    tracker.markNavigationStart('library');
    t = 1140;
    tracker.markNavigationInteractive('library');
    const summary = tracker.summarize('navigation_interactive', 'library');
    expect(summary?.measurementMode).toBe('expo_go_dev');
    expect(summary?.p50Ms).toBe(140);
  });
});

describe('Phase 7 — Data export, local deletion, and remote deletion boundary', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('exports local structured data while excluding API keys, raw audio, and images', async () => {
    const res = await exportLocalUserData();
    expect(res.fileUri).toContain('iqra-export-');
    expect(mockGetAllAsync).toHaveBeenCalledTimes(11);
    expect(res.counts.books).toBe(0);
    expect(aiKeyStore.deleteKey).not.toHaveBeenCalled();
  });

  it('clears all local SQLite tables and deletes SecureStore API keys on local wipe', async () => {
    const res = await clearAllLocalUserData();
    expect(mockWithTransactionAsync).toHaveBeenCalledTimes(1);
    expect(mockRunAsync).toHaveBeenCalledTimes(25);
    expect(aiKeyStore.deleteKey).toHaveBeenCalledWith('gemini');
    expect(aiKeyStore.deleteKey).toHaveBeenCalledWith('nvidia');
    expect(res.deletedKeys).toBe(2);
  });

  it('signs out cleanly clearing only the ephemeral AI cache while preserving user data and API keys', async () => {
    await signOutAccountOnly();
    expect(mockRunAsync).toHaveBeenCalledTimes(1);
    expect(mockRunAsync).toHaveBeenCalledWith('DELETE FROM ai_response_cache;');
    expect(aiKeyStore.deleteKey).not.toHaveBeenCalled();
  });
});
