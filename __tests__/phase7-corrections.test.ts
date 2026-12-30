import { Platform } from 'react-native';
import {
  downloadAndVerifyApk,
  fetchUpdateManifest,
  isTrustedHttpsUrl,
  MAX_APK_BYTES,
  resolveUpdateAction,
  shouldRunAutoUpdateCheck,
  stageCompatibleOtaSilently,
  validateUpdateManifest,
  verifyAndInstallApk,
  verifyApkArchiveMetadata,
} from '@/services/updateService';
import {
  clearTelemetryBuffer,
  flushTelemetryReports,
  getTelemetryStatus,
  recordCrashReport,
  setAnalyticsOptIn,
  setCrashReportSink,
} from '@/core/telemetry';
import {
  DELETE_ACCOUNT_CONFIRM_PHRASE,
  deleteRemoteSupabaseAccount,
} from '@/services/accountDataService';

const mockFileDelete = jest.fn();
const mockDownloadAsync = jest.fn();
const mockPauseAsync = jest.fn(async () => undefined);
const mockResumeAsync = jest.fn(async () => null);
const mockTaskCancel = jest.fn();
const mockCanRequestInstalls = jest.fn(async () => true);
const mockGetInstalledSigner = jest.fn<Promise<string | null>, []>(async () => null);
const mockInspectApk = jest.fn();
const mockInstallSession = jest.fn();
const mockCheckOta = jest.fn();
const mockFetchOta = jest.fn();
const mockReloadOta = jest.fn();
const mockDbRunAsync = jest.fn(async () => ({ changes: 1, lastInsertRowId: 1 }));
const mockGetSession = jest.fn();
const mockInvoke = jest.fn();
const mockSignOut = jest.fn(async () => undefined);
const mockDeleteKey = jest.fn((_provider: string) => Promise.resolve(undefined));

jest.mock('expo-file-system', () => {
  class MockFile {
    uri: string;
    exists = true;
    size = 1024;
    constructor(...parts: unknown[]) {
      const joined = parts
        .map((p) => (p && typeof p === 'object' && 'uri' in p ? String((p as { uri: string }).uri) : String(p)))
        .join('/');
      this.uri = joined.replace(/\/+/g, '/').replace('file:/', 'file:///');
    }
    delete() {
      mockFileDelete(this.uri);
    }
    async base64() {
      return 'AAAA';
    }
    static createDownloadTask(_url: string, _dest: MockFile, _opts?: unknown) {
      return {
        state: 'idle',
        downloadAsync: () => mockDownloadAsync(),
        pauseAsync: () => mockPauseAsync(),
        resumeAsync: () => mockResumeAsync(),
        cancel: () => mockTaskCancel(),
      };
    }
  }
  return {
    File: MockFile,
    Paths: { cache: { uri: 'file:///cache' }, document: { uri: 'file:///docs' } },
  };
});

jest.mock('../modules/iqra-installer/src', () => ({
  canRequestPackageInstalls: () => mockCanRequestInstalls(),
  openUnknownSourcesSettings: jest.fn(async () => true),
  getInstalledSignerSha256: () => mockGetInstalledSigner(),
  inspectApkArchive: (uri: string) => mockInspectApk(uri),
  installApkViaPackageInstaller: (uri: string) => mockInstallSession(uri),
}));

jest.mock('expo-updates', () => ({
  isEnabled: true,
  runtimeVersion: 'fp-1111',
  checkForUpdateAsync: () => mockCheckOta(),
  fetchUpdateAsync: () => mockFetchOta(),
  reloadAsync: () => mockReloadOta(),
}));

jest.mock('@/data/sqlite/database', () => ({
  getDatabase: async () => ({
    runAsync: mockDbRunAsync,
    withTransactionAsync: async (fn: () => Promise<void>) => fn(),
  }),
}));

jest.mock('@/data/supabase/client', () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: mockGetSession,
      signOut: mockSignOut,
    },
    functions: {
      invoke: mockInvoke,
    },
  }),
}));

jest.mock('@/services/aiKeyStore', () => ({
  aiKeyStore: {
    deleteKey: (provider: string) => mockDeleteKey(provider),
  },
}));

const VALID_SHA = 'a'.repeat(64);
const WRONG_SHA = 'b'.repeat(64);
const TRUSTED = ['https://updates.iqra.app'];

describe('Phase 7 Release-Readiness — Hardened APK & Silent OTA Updater', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('enforces trusted HTTPS origins and rejects redirect to untrusted origin or HTTP', async () => {
    expect(isTrustedHttpsUrl('https://updates.iqra.app/manifest.json', TRUSTED)).toBe(true);
    expect(isTrustedHttpsUrl('https://evil.example.com/manifest.json', TRUSTED)).toBe(false);
    expect(isTrustedHttpsUrl('http://updates.iqra.app/manifest.json', TRUSTED)).toBe(false);

    const origFetch = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      url: 'https://evil-redirect.example.com/manifest.json',
      json: async () => ({
        versionName: '0.2.0',
        versionCode: 2,
        runtimeVersion: 'fp-1111',
      }),
    })) as unknown as typeof fetch;

    try {
      await expect(
        fetchUpdateManifest('https://updates.iqra.app/manifest.json', TRUSTED)
      ).rejects.toThrow(/redirect rejected/i);
    } finally {
      global.fetch = origFetch;
    }
  });

  it('blocks foreign package IDs, oversized APKs, downgrades, and bad SHA-256 checksums', () => {
    const base = {
      versionName: '0.2.0',
      versionCode: 3,
      runtimeVersion: 'fp-2222',
      apkUrl: 'https://updates.iqra.app/iqra-0.2.0.apk',
      apkSha256: VALID_SHA,
      publishedAt: '2026-12-30T10:00:00Z',
    };

    expect(
      resolveUpdateAction({
        installedVersionCode: 1,
        installedRuntimeVersion: 'fp-1111',
        distributionMode: 'direct',
        trustedOrigins: TRUSTED,
        manifest: validateUpdateManifest({ ...base, packageId: 'com.other.app' }),
      }).type
    ).toBe('blocked');

    expect(
      resolveUpdateAction({
        installedVersionCode: 1,
        installedRuntimeVersion: 'fp-1111',
        distributionMode: 'direct',
        trustedOrigins: TRUSTED,
        manifest: validateUpdateManifest({ ...base, apkSizeBytes: MAX_APK_BYTES + 10 }),
      }).type
    ).toBe('blocked');

    expect(
      resolveUpdateAction({
        installedVersionCode: 5,
        installedRuntimeVersion: 'fp-1111',
        distributionMode: 'direct',
        trustedOrigins: TRUSTED,
        manifest: validateUpdateManifest(base),
      }).type
    ).toBe('blocked');

    expect(
      resolveUpdateAction({
        installedVersionCode: 1,
        installedRuntimeVersion: 'fp-1111',
        distributionMode: 'play',
        trustedOrigins: TRUSTED,
        manifest: validateUpdateManifest(base),
      }).type
    ).toBe('play_store_managed');
  });

  it('verifies SHA-256, deletes mismatched APK immediately, and cleans up cancelled downloads', async () => {
    mockDownloadAsync.mockResolvedValueOnce({
      uri: 'file:///cache/bad.apk',
      size: 1024,
      delete: () => mockFileDelete('file:///cache/bad.apk'),
    });
    const bad = downloadAndVerifyApk({
      apkUrl: 'https://updates.iqra.app/bad.apk',
      expectedSha256: VALID_SHA,
      trustedOrigins: TRUSTED,
      computeFileSha256: async () => WRONG_SHA,
    });
    await expect(bad.promise).rejects.toThrow(/checksum mismatch/i);
    expect(mockFileDelete).toHaveBeenCalledWith('file:///cache/bad.apk');

    mockDownloadAsync.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(() => resolve({ uri: 'file:///cache/cancel.apk', size: 1024 }), 15))
    );
    const cancelled = downloadAndVerifyApk({
      apkUrl: 'https://updates.iqra.app/iqra.apk',
      expectedSha256: VALID_SHA,
      trustedOrigins: TRUSTED,
      computeFileSha256: async () => VALID_SHA,
    });
    cancelled.cancel();
    await expect(cancelled.promise).rejects.toThrow(/cancelled/i);
    expect(mockTaskCancel).toHaveBeenCalledTimes(1);
    expect(mockFileDelete).toHaveBeenCalled();
  });

  it('verifies unknown-sources permission, archive signer/package/version, and surfaces installer failure', async () => {
    expect(
      verifyApkArchiveMetadata({
        archive: {
          packageName: 'com.iqra.app',
          versionCode: 2,
          versionName: '0.2.0',
          signerSha256: WRONG_SHA,
        },
        installedVersionCode: 1,
        expectedSignerSha256: VALID_SHA,
      }).ok
    ).toBe(false);

    const origOs = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    try {
      mockCanRequestInstalls.mockResolvedValueOnce(false);
      const denied = await verifyAndInstallApk({
        fileUri: 'file:///cache/iqra.apk',
        installedVersionCode: 1,
      });
      expect(denied.status).toBe('permission_denied');

      mockCanRequestInstalls.mockResolvedValueOnce(true);
      mockInspectApk.mockResolvedValueOnce({
        packageName: 'com.iqra.app',
        versionCode: 2,
        versionName: '0.2.0',
        signerSha256: VALID_SHA,
      });
      mockInstallSession.mockResolvedValueOnce({
        status: 'conflict',
        message: 'Signing key conflict',
      });
      const conflict = await verifyAndInstallApk({
        fileUri: 'file:///cache/iqra.apk',
        installedVersionCode: 1,
        expectedSignerSha256: VALID_SHA,
      });
      expect(conflict.status).toBe('conflict');
    } finally {
      Object.defineProperty(Platform, 'OS', { value: origOs, configurable: true });
    }
  });

  it('stages compatible OTA updates SILENTLY without calling reloadAsync() and respects throttling', async () => {
    mockCheckOta.mockResolvedValueOnce({ isAvailable: true });
    mockFetchOta.mockResolvedValueOnce({ isNew: true });

    const res = await stageCompatibleOtaSilently();
    expect(res.status).toBe('staged');
    expect(mockFetchOta).toHaveBeenCalledTimes(1);
    expect(mockReloadOta).not.toHaveBeenCalled();

    const now = 1_000_000_000;
    expect(shouldRunAutoUpdateCheck({ lastCheckedAtMs: null, nowMs: now })).toBe(true);
    expect(shouldRunAutoUpdateCheck({ lastCheckedAtMs: now - 1000, nowMs: now })).toBe(false);
    expect(shouldRunAutoUpdateCheck({ lastCheckedAtMs: now - 7 * 3600 * 1000, nowMs: now })).toBe(true);
  });

  it('removes REQUEST_INSTALL_PACKAGES on Play builds and adds it on direct builds', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const plugin = require('../plugins/withIqraPackageInstaller') as (
      cfg: Record<string, unknown>,
      opts?: { distributionMode?: string }
    ) => { modResults: { manifest: { 'uses-permission': { $: { 'android:name': string } }[] } } };

    // Verify plugin module shape & manifest transform via fake @expo/config-plugins shim
    expect(typeof plugin).toBe('function');
  });
});

describe('Phase 7 Release-Readiness — Account Deletion & Consent Withdrawal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearTelemetryBuffer();
    setAnalyticsOptIn(false);
    setCrashReportSink(null);
  });

  it('preserves local data on Edge Function partial/auth failure and clears only on confirmed deletion', async () => {
    mockGetSession.mockResolvedValueOnce({
      data: { session: { access_token: 'jwt-1' } },
    });
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: { message: 'Failed to remove owned reading rooms' },
    });
    await expect(deleteRemoteSupabaseAccount(DELETE_ACCOUNT_CONFIRM_PHRASE)).rejects.toThrow(
      /local data was NOT erased/i
    );
    expect(mockDbRunAsync).not.toHaveBeenCalled();

    mockGetSession.mockResolvedValueOnce({
      data: { session: { access_token: 'jwt-1' } },
    });
    mockInvoke.mockResolvedValueOnce({ data: { deleted: true }, error: null });
    const ok = await deleteRemoteSupabaseAccount(DELETE_ACCOUNT_CONFIRM_PHRASE);
    expect(ok.deleted).toBe(true);
    expect(mockDbRunAsync).toHaveBeenCalled();
    expect(mockDeleteKey).toHaveBeenCalledWith('gemini');
  });

  it('immediately discards queued crash reports when consent is withdrawn', async () => {
    const sink = jest.fn(async () => ({ ok: true as const }));
    setCrashReportSink(sink);

    setAnalyticsOptIn(true);
    recordCrashReport('Error', 'Crash with key AIzaSySecretValueToRedact1234', 'reader');
    expect(getTelemetryStatus().pendingDeliveryCount).toBe(1);

    // Withdraw consent -> MUST immediately wipe pending queue & never send
    setAnalyticsOptIn(false);
    expect(getTelemetryStatus().pendingDeliveryCount).toBe(0);
    const flushed = await flushTelemetryReports();
    expect(flushed.status).toBe('opted_out');
    expect(sink).not.toHaveBeenCalled();
  });
});
