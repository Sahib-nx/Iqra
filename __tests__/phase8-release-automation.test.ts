import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Platform } from 'react-native';

import {
  DEFAULT_TRUSTED_UPDATE_ORIGINS,
  fetchUpdateManifest,
  getInstalledAppVersion,
  resolveUpdateAction,
  stageCompatibleOtaSilently,
  verifyAndInstallApk,
} from '@/services/updateService';

const mockGetInstalledSignerSha256 = jest.fn<Promise<string | null>, []>(async () => null);
const mockInspectApkArchive = jest.fn();
const mockInstallApkSession = jest.fn();
const mockCheckOta = jest.fn(async () => ({ isAvailable: true }));
const mockFetchOta = jest.fn(async () => ({ isNew: true }));
const mockReloadOta = jest.fn(async () => undefined);

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      version: '0.2.0',
      android: { versionCode: 2 },
      extra: {
        updateChannel: 'production',
        updateManifestUrl:
          'https://github.com/example/iqra/releases/latest/download/update-manifest.json',
        updateTrustedOrigins: '',
      },
    },
  },
}));

jest.mock('expo-updates', () => ({
  isEnabled: true,
  runtimeVersion: 'fp-native-2',
  channel: 'production',
  updateId: '12345678-abcd-ef00-0000-000000000000',
  checkForUpdateAsync: () => mockCheckOta(),
  fetchUpdateAsync: () => mockFetchOta(),
  reloadAsync: () => mockReloadOta(),
}));

jest.mock('expo-file-system', () => ({
  File: class MockFile {
    uri: string;
    exists = false;
    constructor(uri: string) {
      this.uri = uri;
    }
    delete() {}
  },
  Paths: { cache: { uri: 'file:///cache' } },
}));

jest.mock('../modules/iqra-installer/src', () => ({
  canRequestPackageInstalls: jest.fn(async () => true),
  openUnknownSourcesSettings: jest.fn(async () => true),
  getInstalledSignerSha256: () => mockGetInstalledSignerSha256(),
  sha256LocalFile: jest.fn(async () => null),
  inspectApkArchive: (uri: string) => mockInspectApkArchive(uri),
  installApkViaPackageInstaller: (uri: string) => mockInstallApkSession(uri),
}));

describe('Phase 8 — Release Automation, Channel Isolation & Signer Hardening', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iqra-p8-'));
  const fakeApkPath = path.join(tmpDir, 'iqra-0.3.0-code3.apk');
  const fakeApkBytes = Buffer.from('PK\x03\x04iqra-signed-apk-test-fixture');
  const fakeSha256 = crypto.createHash('sha256').update(fakeApkBytes).digest('hex');
  const signerA = 'a'.repeat(64);
  const signerB = 'b'.repeat(64);

  beforeAll(() => {
    fs.writeFileSync(fakeApkPath, fakeApkBytes);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetInstalledSignerSha256.mockResolvedValue(signerA);
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reads installed version, versionCode, channel, and manifest URL from expoConfig', () => {
    const installed = getInstalledAppVersion();
    expect(installed.versionName).toBe('0.2.0');
    expect(installed.versionCode).toBe(2);
    expect(installed.updateChannel).toBe('production');
    expect(installed.manifestUrl).toBe(
      'https://github.com/example/iqra/releases/latest/download/update-manifest.json'
    );
    expect(installed.trustedOrigins).toEqual(DEFAULT_TRUSTED_UPDATE_ORIGINS);
  });

  it('blocks preview or untagged manifests from ever reaching production builds', () => {
    const previewManifest = {
      versionName: '0.3.0',
      versionCode: 3,
      runtimeVersion: 'fp-native-3',
      channel: 'preview' as const,
      packageId: 'com.iqra.app',
      apkUrl: 'https://github.com/example/iqra/releases/download/preview-v0.3.0/iqra.apk',
      apkSha256: fakeSha256,
      publishedAt: '2026-12-30T10:00:00Z',
    };

    const blockedPreview = resolveUpdateAction({
      installedVersionCode: 2,
      installedRuntimeVersion: 'fp-native-2',
      installedChannel: 'production',
      distributionMode: 'direct',
      manifest: previewManifest,
      trustedOrigins: DEFAULT_TRUSTED_UPDATE_ORIGINS,
    });
    expect(blockedPreview.type).toBe('blocked');

    const untagged = { ...previewManifest, channel: undefined };
    const blockedUntagged = resolveUpdateAction({
      installedVersionCode: 2,
      installedRuntimeVersion: 'fp-native-2',
      installedChannel: 'production',
      distributionMode: 'direct',
      manifest: untagged,
      trustedOrigins: DEFAULT_TRUSTED_UPDATE_ORIGINS,
    });
    expect(blockedUntagged.type).toBe('blocked');

    const allowedPreview = resolveUpdateAction({
      installedVersionCode: 2,
      installedRuntimeVersion: 'fp-native-2',
      installedChannel: 'preview',
      distributionMode: 'direct',
      manifest: previewManifest,
      trustedOrigins: DEFAULT_TRUSTED_UPDATE_ORIGINS,
    });
    expect(allowedPreview.type).toBe('native_apk');
  });

  it('routes same fingerprint to silent OTA (never calls reloadAsync) and changed fingerprint to APK / Play', async () => {
    const origFetch = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      url: 'https://objects.githubusercontent.com/github-production-release-asset-123/manifest.json',
      json: async () => ({
        versionName: '0.2.1',
        versionCode: 3,
        runtimeVersion: 'fp-native-2',
        channel: 'production',
        packageId: 'com.iqra.app',
        releaseNotes: 'JS-only fix',
        publishedAt: '2026-12-30T10:00:00Z',
      }),
    })) as unknown as typeof fetch;

    try {
      const otaManifest = await fetchUpdateManifest(
        'https://github.com/example/iqra/releases/latest/download/update-manifest.json',
        DEFAULT_TRUSTED_UPDATE_ORIGINS
      );
      const otaDecision = resolveUpdateAction({
        installedVersionCode: 2,
        installedRuntimeVersion: 'fp-native-2',
        installedChannel: 'production',
        distributionMode: 'direct',
        manifest: otaManifest,
        trustedOrigins: DEFAULT_TRUSTED_UPDATE_ORIGINS,
      });
      expect(otaDecision.type).toBe('ota_compatible');

      const staged = await stageCompatibleOtaSilently();
      expect(staged.status).toBe('staged');
      expect(mockFetchOta).toHaveBeenCalledTimes(1);
      expect(mockReloadOta).not.toHaveBeenCalled();

      const nativeManifest = {
        ...otaManifest,
        versionName: '0.3.0',
        runtimeVersion: 'fp-native-3',
        apkUrl: 'https://github.com/example/iqra/releases/download/v0.3.0/iqra.apk',
        apkSha256: fakeSha256,
      };
      const directNative = resolveUpdateAction({
        installedVersionCode: 2,
        installedRuntimeVersion: 'fp-native-2',
        installedChannel: 'production',
        distributionMode: 'direct',
        manifest: nativeManifest,
        trustedOrigins: DEFAULT_TRUSTED_UPDATE_ORIGINS,
      });
      expect(directNative.type).toBe('native_apk');

      const playDecision = resolveUpdateAction({
        installedVersionCode: 2,
        installedRuntimeVersion: 'fp-native-2',
        installedChannel: 'production',
        distributionMode: 'play',
        manifest: nativeManifest,
        trustedOrigins: DEFAULT_TRUSTED_UPDATE_ORIGINS,
      });
      expect(playDecision.type).toBe('play_store_managed');
    } finally {
      global.fetch = origFetch;
    }
  });

  it('rejects APK signer mismatch directly against the installed app certificate', async () => {
    const origOs = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    try {
      mockGetInstalledSignerSha256.mockResolvedValueOnce(signerA);
      mockInspectApkArchive.mockResolvedValueOnce({
        packageName: 'com.iqra.app',
        versionCode: 3,
        versionName: '0.3.0',
        signerSha256: signerB,
      });

      const rejected = await verifyAndInstallApk({
        fileUri: 'file:///cache/iqra.apk',
        installedVersionCode: 2,
        expectedSignerSha256: signerB,
      });
      expect(rejected.status).toBe('invalid');
      expect(mockInstallApkSession).not.toHaveBeenCalled();

      mockGetInstalledSignerSha256.mockResolvedValueOnce(signerA);
      mockInspectApkArchive.mockResolvedValueOnce({
        packageName: 'com.iqra.app',
        versionCode: 3,
        versionName: '0.3.0',
        signerSha256: signerA,
      });
      mockInstallApkSession.mockResolvedValueOnce({
        status: 'pending_user_action',
        message: 'Confirm installation.',
      });

      const accepted = await verifyAndInstallApk({
        fileUri: 'file:///cache/iqra.apk',
        installedVersionCode: 2,
        expectedSignerSha256: signerA,
      });
      expect(accepted.status).toBe('pending_user_action');
      expect(mockInstallApkSession).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(Platform, 'OS', { value: origOs, configurable: true });
    }
  });

  it('generates channel-scoped manifests and rejects preview->production path, downgrades, and bad origins', () => {
    const outPath = path.join(tmpDir, 'update-manifest.json');
    const sumsPath = path.join(tmpDir, 'SHA256SUMS.txt');
    const scriptPath = path.resolve('scripts/generate-update-manifest.mjs');

    execFileSync(
      'node',
      [
        scriptPath,
        '--version-name',
        '0.3.0',
        '--version-code',
        '3',
        '--previous-version-code',
        '2',
        '--runtime-version',
        'fp-native-3',
        '--channel',
        'production',
        '--apk-path',
        fakeApkPath,
        '--apk-url',
        'https://github.com/example/iqra/releases/download/v0.3.0/iqra-0.3.0-code3.apk',
        '--expected-signer-sha256',
        signerA,
        '--release-notes',
        'Adds PDF bookmark sync',
        '--out',
        outPath,
        '--checksums-out',
        sumsPath,
      ],
      { encoding: 'utf8' }
    );

    const manifest = JSON.parse(fs.readFileSync(outPath, 'utf8')) as Record<string, unknown>;
    expect(manifest.channel).toBe('production');
    expect(manifest.packageId).toBe('com.iqra.app');
    expect(manifest.apkSha256).toBe(fakeSha256);
    expect(manifest.apkSizeBytes).toBe(fakeApkBytes.byteLength);
    expect(fs.readFileSync(sumsPath, 'utf8')).toContain(fakeSha256);

    // Colon-separated uppercase SHA-256 cert digest normalizes cleanly to 64-char lowercase hex
    const colonOutPath = path.join(tmpDir, 'update-manifest-colon.json');
    const colonSigner = signerA.toUpperCase().match(/.{2}/g)?.join(':') ?? '';
    execFileSync(
      'node',
      [
        scriptPath,
        '--version-name',
        '0.3.0',
        '--version-code',
        '3',
        '--runtime-version',
        'fp-native-3',
        '--channel',
        'production',
        '--apk-path',
        fakeApkPath,
        '--apk-url',
        'https://github.com/example/iqra/releases/download/v0.3.0/iqra-0.3.0-code3.apk',
        '--expected-signer-sha256',
        colonSigner,
        '--out',
        colonOutPath,
      ],
      { encoding: 'utf8' }
    );
    const colonManifest = JSON.parse(fs.readFileSync(colonOutPath, 'utf8')) as Record<string, unknown>;
    expect(colonManifest.expectedSignerSha256).toBe(signerA);

    // Preview must never target production update-manifest.json
    expect(() =>
      execFileSync(
        'node',
        [
          scriptPath,
          '--version-name',
          '0.3.0',
          '--version-code',
          '3',
          '--runtime-version',
          'fp-native-3',
          '--channel',
          'preview',
          '--apk-path',
          fakeApkPath,
          '--apk-url',
          'https://github.com/example/iqra/releases/download/preview/update-manifest.json',
        ],
        { stdio: 'pipe' }
      )
    ).toThrow();

    // Downgrade rejected
    expect(() =>
      execFileSync(
        'node',
        [
          scriptPath,
          '--version-name',
          '0.2.0',
          '--version-code',
          '2',
          '--previous-version-code',
          '2',
          '--runtime-version',
          'fp-native-2',
          '--channel',
          'production',
          '--apk-path',
          fakeApkPath,
          '--apk-url',
          'https://github.com/example/iqra/releases/download/v0.2.0/iqra.apk',
        ],
        { stdio: 'pipe' }
      )
    ).toThrow();

    // Untrusted origin rejected
    expect(() =>
      execFileSync(
        'node',
        [
          scriptPath,
          '--version-name',
          '0.3.0',
          '--version-code',
          '3',
          '--runtime-version',
          'fp-native-3',
          '--channel',
          'production',
          '--apk-path',
          fakeApkPath,
          '--apk-url',
          'https://evil.example.com/iqra.apk',
        ],
        { stdio: 'pipe' }
      )
    ).toThrow();
  });

  it('enforces EAS channel parity, direct/Play separation, and valid non-interactive rollback workflows', () => {
    const eas = JSON.parse(fs.readFileSync(path.resolve('eas.json'), 'utf8')) as {
      build: Record<string, { channel?: string; android?: { buildType?: string }; env?: Record<string, string> }>;
    };

    expect(eas.build.preview?.channel).toBe('preview');
    expect(eas.build.preview?.env?.EXPO_PUBLIC_APP_ENV).toBe('preview');
    expect(eas.build.production?.channel).toBe('production');
    expect(eas.build.production?.android?.buildType).toBe('apk');
    expect(eas.build.production?.env?.IQRA_DISTRIBUTION_MODE).toBe('direct');
    expect(eas.build['production-play']?.channel).toBe('production');
    expect(eas.build['production-play']?.android?.buildType).toBe('app-bundle');
    expect(eas.build['production-play']?.env?.IQRA_DISTRIBUTION_MODE).toBe('play');

    const otaYml = fs.readFileSync(path.resolve('.github/workflows/release-ota.yml'), 'utf8');
    expect(otaYml).toContain('eas update:roll-back-to-embedded');
    expect(otaYml).toContain('Manifest parity check failed');
    expect(otaYml).toContain('FP="$FP" node -e');

    const apkYml = fs.readFileSync(path.resolve('.github/workflows/release-android-apk.yml'), 'utf8');
    expect(apkYml).toContain('force_rebuild_reason');
    expect(apkYml).toContain('update-manifest-preview.json');
    expect(apkYml).toContain('refusing to overwrite an immutable release');

    const out = execFileSync('node', [path.resolve('scripts/validate-workflows.mjs')], {
      encoding: 'utf8',
    });
    expect(out).toContain('Workflow validation PASSED');
  });
});
