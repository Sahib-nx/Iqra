import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { File, Paths, type DownloadTask } from 'expo-file-system';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';

import {
  canRequestPackageInstalls,
  getInstalledSignerSha256,
  inspectApkArchive,
  installApkViaPackageInstaller,
  openUnknownSourcesSettings,
  sha256LocalFile,
  type ApkArchiveInfo,
  type PackageInstallResult,
} from '../../modules/iqra-installer/src';
import type { DistributionMode } from '@/core/env';

export const EXPECTED_ANDROID_PACKAGE_ID = 'com.iqra.app';
export const MAX_APK_BYTES = 150 * 1024 * 1024; // 150 MB hard safety cap
export const UPDATE_CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 hours throttle
export const MANIFEST_FETCH_TIMEOUT_MS = 25_000;
export const MANIFEST_FETCH_MAX_RETRIES = 1;
export const MANIFEST_FETCH_RETRY_DELAY_MS = 800;

/**
 * Default trusted HTTPS origins for GitHub Releases manifests and signed APK redirects.
 * GitHub redirects release asset downloads from github.com to objects.githubusercontent.com
 * or release-assets.githubusercontent.com.
 */
export const DEFAULT_TRUSTED_UPDATE_ORIGINS: readonly string[] = [
  'https://github.com',
  'https://objects.githubusercontent.com',
  'https://release-assets.githubusercontent.com',
];

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export interface InstalledAppVersion {
  versionName: string;
  versionCode: number;
  updateChannel: string;
  manifestUrl: string;
  trustedOrigins: string[];
}

/**
 * Reads installed app version, versionCode, channel, and update endpoints from Expo runtime config
 * (`Constants.expoConfig`) with public env fallbacks so native releases never compare
 * against a stale hardcoded versionCode.
 */
export function getInstalledAppVersion(): InstalledAppVersion {
  const expoConfig = Constants.expoConfig;
  const extra = (expoConfig?.extra ?? {}) as Record<string, unknown>;
  const versionName =
    typeof expoConfig?.version === 'string' && expoConfig.version.trim()
      ? expoConfig.version.trim()
      : '0.1.0';
  const rawCode = expoConfig?.android?.versionCode;
  const versionCode =
    typeof rawCode === 'number' && Number.isInteger(rawCode) && rawCode >= 1 ? rawCode : 1;

  const extraChannel =
    typeof extra.updateChannel === 'string' ? extra.updateChannel.trim().toLowerCase() : '';
  const updateChannel = extraChannel || (Updates.channel ?? 'development').trim().toLowerCase();

  const extraManifest =
    typeof extra.updateManifestUrl === 'string' ? extra.updateManifestUrl.trim() : '';
  const manifestUrl =
    extraManifest || (process.env.EXPO_PUBLIC_UPDATE_MANIFEST_URL ?? '').trim();

  const extraOrigins =
    typeof extra.updateTrustedOrigins === 'string' ? extra.updateTrustedOrigins.trim() : '';
  const configuredOrigins = parseTrustedOrigins(
    extraOrigins || process.env.EXPO_PUBLIC_UPDATE_TRUSTED_ORIGINS
  );
  const trustedOrigins =
    configuredOrigins.length > 0 ? configuredOrigins : [...DEFAULT_TRUSTED_UPDATE_ORIGINS];

  return {
    versionName,
    versionCode,
    updateChannel,
    manifestUrl,
    trustedOrigins,
  };
}

export type UpdateChannel = 'preview' | 'production';

export interface UpdateManifest {
  versionName: string;
  versionCode: number;
  runtimeVersion: string;
  channel?: UpdateChannel;
  packageId?: string;
  /** HTTPS URL to signed Android APK (required only when runtimeVersion differs) */
  apkUrl?: string | null;
  /** Lowercase 64-char hex SHA-256 digest of the signed APK */
  apkSha256?: string | null;
  /** Optional expected APK size in bytes (enforced against MAX_APK_BYTES and download size) */
  apkSizeBytes?: number | null;
  /** Expected release signing certificate SHA-256 (verified before opening installer session) */
  expectedSignerSha256?: string | null;
  /** Optional future detached Ed25519 manifest signature (see security notes in docs) */
  manifestSignature?: string | null;
  releaseNotes?: string;
  publishedAt: string;
  isMandatory?: boolean;
}

export type UpdateAction =
  | { type: 'up_to_date'; reason: string }
  | { type: 'ota_compatible'; manifest: UpdateManifest }
  | {
      type: 'native_apk';
      manifest: UpdateManifest;
      apkUrl: string;
      apkSha256: string;
      apkSizeBytes: number | null;
      expectedSignerSha256: string | null;
    }
  | { type: 'play_store_managed'; manifest: UpdateManifest }
  | { type: 'blocked'; reason: string };

/**
 * Parses comma-separated trusted HTTPS origins from EXPO_PUBLIC_UPDATE_TRUSTED_ORIGINS.
 */
export function parseTrustedOrigins(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map((o) => {
      try {
        const u = new URL(o.trim());
        return u.protocol === 'https:' ? u.origin.toLowerCase() : '';
      } catch {
        return '';
      }
    })
    .filter(Boolean);
}

/**
 * Enforces HTTPS AND optional pinned trusted-origin allowlist.
 * If `trustedOrigins` is provided and non-empty, URL origin MUST match exactly.
 */
export function isTrustedHttpsUrl(
  raw: string | null | undefined,
  trustedOrigins?: readonly string[]
): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    if (trustedOrigins && trustedOrigins.length > 0) {
      return trustedOrigins.includes(parsed.origin.toLowerCase());
    }
    return true;
  } catch {
    return false;
  }
}

export function shouldRunAutoUpdateCheck(params: {
  lastCheckedAtMs: number | null;
  nowMs: number;
  cooldownMs?: number;
}): boolean {
  if (params.lastCheckedAtMs === null) return true;
  return params.nowMs - params.lastCheckedAtMs >= (params.cooldownMs ?? UPDATE_CHECK_COOLDOWN_MS);
}

export function validateUpdateManifest(raw: unknown): UpdateManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Update manifest is empty or malformed.');
  }
  const obj = raw as Record<string, unknown>;
  const versionName = typeof obj.versionName === 'string' ? obj.versionName.trim() : '';
  const versionCode = typeof obj.versionCode === 'number' ? obj.versionCode : Number.NaN;
  const runtimeVersion =
    typeof obj.runtimeVersion === 'string' ? obj.runtimeVersion.trim() : '';
  const publishedAt = typeof obj.publishedAt === 'string' ? obj.publishedAt.trim() : '';

  if (!versionName || !Number.isInteger(versionCode) || versionCode < 1 || !runtimeVersion) {
    throw new Error('Update manifest is missing required version or runtime fingerprint fields.');
  }

  const apkSizeBytes =
    typeof obj.apkSizeBytes === 'number' && Number.isFinite(obj.apkSizeBytes) && obj.apkSizeBytes > 0
      ? Math.floor(obj.apkSizeBytes)
      : null;

  const rawChannel =
    typeof obj.channel === 'string' ? obj.channel.trim().toLowerCase() : undefined;
  const channel: UpdateChannel | undefined =
    rawChannel === 'preview' || rawChannel === 'production' ? rawChannel : undefined;
  if (rawChannel && !channel) {
    throw new Error(`Update manifest contains invalid channel "${rawChannel}".`);
  }

  return {
    versionName,
    versionCode,
    runtimeVersion,
    channel,
    packageId: typeof obj.packageId === 'string' ? obj.packageId.trim() : undefined,
    apkUrl: typeof obj.apkUrl === 'string' ? obj.apkUrl.trim() : null,
    apkSha256: typeof obj.apkSha256 === 'string' ? obj.apkSha256.trim().toLowerCase() : null,
    apkSizeBytes,
    expectedSignerSha256:
      typeof obj.expectedSignerSha256 === 'string'
        ? obj.expectedSignerSha256.trim().toLowerCase()
        : null,
    manifestSignature:
      typeof obj.manifestSignature === 'string' ? obj.manifestSignature.trim() : null,
    releaseNotes: typeof obj.releaseNotes === 'string' ? obj.releaseNotes.trim() : '',
    publishedAt: publishedAt || new Date().toISOString(),
    isMandatory: Boolean(obj.isMandatory),
  };
}

/**
 * Pure runtime-compatibility & security router (Spec §12):
 * - Rejects downgrades, foreign package IDs, untrusted origins, non-HTTPS URLs,
 *   oversized APKs (> 150 MB), and invalid SHA-256 checksums.
 * - Routes identical runtimeVersion fingerprint -> silent Expo OTA.
 * - Routes changed runtimeVersion fingerprint -> native APK PackageInstaller flow.
 * - Respects Google Play distribution mode (never self-installs on Play builds).
 */
export function resolveUpdateAction(params: {
  installedVersionCode: number;
  installedRuntimeVersion: string;
  installedChannel?: string | null;
  distributionMode: DistributionMode;
  manifest: UpdateManifest;
  trustedOrigins?: readonly string[];
  expectedPackageId?: string;
}): UpdateAction {
  const {
    installedVersionCode,
    installedRuntimeVersion,
    installedChannel,
    distributionMode,
    manifest,
    trustedOrigins,
    expectedPackageId = EXPECTED_ANDROID_PACKAGE_ID,
  } = params;

  const normalizedChannel = (installedChannel ?? '').trim().toLowerCase();
  if (normalizedChannel === 'production' && manifest.channel !== 'production') {
    return {
      type: 'blocked',
      reason: `Channel isolation blocked update: production builds accept only production manifests (got ${manifest.channel ?? 'missing'}).`,
    };
  }
  if (
    normalizedChannel === 'preview' &&
    manifest.channel &&
    manifest.channel !== 'preview'
  ) {
    return {
      type: 'blocked',
      reason: `Channel isolation blocked update: preview builds cannot consume ${manifest.channel} manifests.`,
    };
  }

  if (manifest.packageId && manifest.packageId !== expectedPackageId) {
    return {
      type: 'blocked',
      reason: `Package ID mismatch (expected ${expectedPackageId}, got ${manifest.packageId}).`,
    };
  }

  if (manifest.versionCode < installedVersionCode) {
    return {
      type: 'blocked',
      reason: `Downgrade blocked (installed v${installedVersionCode} > manifest v${manifest.versionCode}). Rollbacks must ship with a higher versionCode.`,
    };
  }

  if (manifest.versionCode === installedVersionCode) {
    return {
      type: 'up_to_date',
      reason: `You are up to date (v${manifest.versionCode}).`,
    };
  }

  if (manifest.runtimeVersion === installedRuntimeVersion) {
    return { type: 'ota_compatible', manifest };
  }

  if (distributionMode === 'play') {
    return { type: 'play_store_managed', manifest };
  }

  if (!isTrustedHttpsUrl(manifest.apkUrl, trustedOrigins)) {
    return {
      type: 'blocked',
      reason: 'Native APK URL blocked: must use HTTPS on a trusted update origin.',
    };
  }

  if (!manifest.apkSha256 || !SHA256_HEX_RE.test(manifest.apkSha256)) {
    return {
      type: 'blocked',
      reason: 'Native update manifest is missing a valid 64-character SHA-256 checksum.',
    };
  }

  if (manifest.apkSizeBytes != null && manifest.apkSizeBytes > MAX_APK_BYTES) {
    return {
      type: 'blocked',
      reason: `APK exceeds maximum allowed size (${Math.round(MAX_APK_BYTES / (1024 * 1024))} MB).`,
    };
  }

  return {
    type: 'native_apk',
    manifest,
    apkUrl: manifest.apkUrl,
    apkSha256: manifest.apkSha256.toLowerCase(),
    apkSizeBytes: manifest.apkSizeBytes ?? null,
    expectedSignerSha256: manifest.expectedSignerSha256 ?? null,
  };
}

export interface FetchManifestOptions {
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err) return false;
  if (
    typeof err === 'object' &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  ) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /abort|cancel(l)?ed|timed?\s*out/i.test(msg);
}

function isNonRetryableManifestError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /redirect rejected|must use HTTPS|HTTP 4\d\d|missing required|empty or malformed|invalid channel/i.test(
    msg
  );
}

function delayMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetches update manifest enforcing HTTPS, trusted origins, AND final redirect URL validation.
 * Uses a generous timeout (25s) and one bounded retry for high-latency mobile data connections.
 */
export async function fetchUpdateManifest(
  manifestUrl: string,
  trustedOrigins?: readonly string[],
  options?: FetchManifestOptions
): Promise<UpdateManifest> {
  if (!isTrustedHttpsUrl(manifestUrl, trustedOrigins)) {
    throw new Error('Update manifest URL must use HTTPS on a trusted origin.');
  }

  const timeoutMs = options?.timeoutMs ?? MANIFEST_FETCH_TIMEOUT_MS;
  const maxRetries = options?.maxRetries ?? MANIFEST_FETCH_MAX_RETRIES;
  const retryDelay = options?.retryDelayMs ?? MANIFEST_FETCH_RETRY_DELAY_MS;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(manifestUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (res.url && !isTrustedHttpsUrl(res.url, trustedOrigins)) {
        throw new Error('Update manifest redirect rejected: untrusted or non-HTTPS destination.');
      }
      if (!res.ok) {
        throw new Error(`Update server returned HTTP ${res.status}.`);
      }
      const json = (await res.json()) as unknown;
      return validateUpdateManifest(json);
    } catch (err: unknown) {
      lastError = err;
      if (isNonRetryableManifestError(err) || attempt >= maxRetries) {
        break;
      }
      await delayMs(retryDelay);
    } finally {
      clearTimeout(timer);
    }
  }

  if (isAbortOrTimeoutError(lastError)) {
    throw new Error('Update check timed out — check your mobile data connection or try Wi-Fi.');
  }
  throw lastError instanceof Error ? lastError : new Error('Unable to reach the update server.');
}

/**
 * Downloads compatible JS/asset OTA update SILENTLY without calling reloadAsync().
 * The staged bundle applies automatically on the user's next natural cold restart,
 * never interrupting reading.
 */
export async function stageCompatibleOtaSilently(): Promise<{
  status: 'staged' | 'no_update' | 'unavailable';
  message: string;
}> {
  if (!Updates.isEnabled) {
    return {
      status: 'unavailable',
      message:
        'OTA updates are disabled in this development/Expo Go build. Test OTA on a signed release build.',
    };
  }

  const check = await Updates.checkForUpdateAsync();
  if (!check.isAvailable) {
    return {
      status: 'no_update',
      message:
        'No newer JS update is available for this build yet. If you already installed the latest APK, you are up to date.',
    };
  }

  await Updates.fetchUpdateAsync();
  return {
    status: 'staged',
    message: 'Update downloaded silently — it will apply on your next app restart.',
  };
}

export function verifySha256Digest(actualHex: string, expectedHex: string): boolean {
  const actual = actualHex.trim().toLowerCase();
  const expected = expectedHex.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(actual) || !SHA256_HEX_RE.test(expected)) {
    return false;
  }
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) {
    diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Validates parsed APK archive identity, monotonic versionCode, and signing continuity
 * before opening a PackageInstaller session.
 */
export function verifyApkArchiveMetadata(params: {
  archive: ApkArchiveInfo;
  expectedPackageId?: string;
  installedVersionCode: number;
  expectedSignerSha256?: string | null;
}): { ok: true } | { ok: false; reason: string } {
  const expectedPkg = params.expectedPackageId ?? EXPECTED_ANDROID_PACKAGE_ID;
  if (params.archive.packageName !== expectedPkg) {
    return {
      ok: false,
      reason: `APK package ID mismatch (${params.archive.packageName} != ${expectedPkg}).`,
    };
  }
  if (params.archive.versionCode <= params.installedVersionCode) {
    return {
      ok: false,
      reason: `APK versionCode (${params.archive.versionCode}) must be newer than installed (${params.installedVersionCode}).`,
    };
  }
  if (params.expectedSignerSha256) {
    if (!params.archive.signerSha256) {
      return { ok: false, reason: 'APK signing certificate could not be verified.' };
    }
    if (!verifySha256Digest(params.archive.signerSha256, params.expectedSignerSha256)) {
      return {
        ok: false,
        reason: 'APK signing certificate does not match the expected release key.',
      };
    }
  }
  return { ok: true };
}

export function deleteTempApkFile(fileUri: string | null | undefined): void {
  if (!fileUri) return;
  try {
    const file = new File(fileUri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Best-effort cleanup
  }
}

export interface ApkDownloadHandle {
  promise: Promise<{ fileUri: string; sha256: string; bytesWritten: number }>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  cancel: () => void;
}

/**
 * Resumable, cancellable APK download using the modern SDK 58 `expo-file-system`
 * `File.createDownloadTask` API (NO deprecated `expo-file-system/legacy` imports).
 * Verifies trusted HTTPS origin, byte size limit, and SHA-256 digest before returning.
 */
export function downloadAndVerifyApk(params: {
  apkUrl: string;
  expectedSha256: string;
  trustedOrigins?: readonly string[];
  expectedSizeBytes?: number | null;
  onProgress?: (progress: number) => void;
  computeFileSha256?: (file: File) => Promise<string>;
}): ApkDownloadHandle {
  const targetFile = new File(Paths.cache, `iqra-update-${Date.now()}.apk`);
  let cancelled = false;
  let activeTask: DownloadTask | null = null;
  let latestBytes = 0;

  const cancel = (): void => {
    cancelled = true;
    try {
      activeTask?.cancel();
    } catch {
      // Ignore cancel race
    }
    deleteTempApkFile(targetFile.uri);
  };

  const pause = async (): Promise<void> => {
    if (activeTask && activeTask.state === 'active') {
      await activeTask.pauseAsync();
    }
  };

  const resume = async (): Promise<void> => {
    if (activeTask && activeTask.state === 'paused') {
      await activeTask.resumeAsync();
    }
  };

  const promise = (async (): Promise<{ fileUri: string; sha256: string; bytesWritten: number }> => {
    if (!isTrustedHttpsUrl(params.apkUrl, params.trustedOrigins)) {
      throw new Error('APK download blocked: URL must use HTTPS on a trusted origin.');
    }
    if (!SHA256_HEX_RE.test(params.expectedSha256)) {
      throw new Error('APK download blocked: missing valid SHA-256 checksum.');
    }
    if (params.expectedSizeBytes && params.expectedSizeBytes > MAX_APK_BYTES) {
      throw new Error('APK download blocked: file exceeds maximum allowed size.');
    }

    activeTask = File.createDownloadTask(params.apkUrl, targetFile, {
      onProgress: ({ bytesWritten, totalBytes }) => {
        latestBytes = bytesWritten;
        if (bytesWritten > MAX_APK_BYTES) {
          cancel();
          return;
        }
        if (cancelled) return;
        if (totalBytes > 0) {
          params.onProgress?.(Math.max(0, Math.min(1, bytesWritten / totalBytes)));
        }
      },
    });

    const completed = await activeTask.downloadAsync();
    if (cancelled) {
      deleteTempApkFile(targetFile.uri);
      throw new Error('Update download cancelled.');
    }
    if (!completed) {
      throw new Error('Update download paused.');
    }

    const actualSize = completed.size ?? latestBytes;
    if (actualSize > MAX_APK_BYTES) {
      deleteTempApkFile(completed.uri);
      throw new Error('Downloaded APK exceeded maximum allowed size and was deleted.');
    }
    if (params.expectedSizeBytes && actualSize > 0 && actualSize !== params.expectedSizeBytes) {
      deleteTempApkFile(completed.uri);
      throw new Error('Downloaded APK size did not match manifest metadata. File was deleted.');
    }

    const digestFn =
      params.computeFileSha256 ??
      (async (f: File): Promise<string> => {
        const nativeDigest = await sha256LocalFile(f.uri);
        if (nativeDigest) {
          return nativeDigest.toLowerCase();
        }
        const rawBytes = await f.bytes();
        const digestBuffer = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, rawBytes);
        return Array.from(new Uint8Array(digestBuffer), (b) =>
          b.toString(16).padStart(2, '0')
        ).join('');
      });

    const actualSha256 = await digestFn(completed);
    if (!verifySha256Digest(actualSha256, params.expectedSha256)) {
      deleteTempApkFile(completed.uri);
      throw new Error(
        'Integrity check failed: downloaded APK SHA-256 checksum mismatch. File was deleted.'
      );
    }

    return {
      fileUri: completed.uri,
      sha256: actualSha256.toLowerCase(),
      bytesWritten: actualSize,
    };
  })();

  return { promise, pause, resume, cancel };
}

/**
 * Verifies unknown-sources permission, inspects archive (package ID, versionCode,
 * signing certificate SHA-256), and commits an Android PackageInstaller Session.
 */
export async function verifyAndInstallApk(params: {
  fileUri: string;
  installedVersionCode: number;
  expectedSignerSha256?: string | null;
}): Promise<PackageInstallResult> {
  if (Platform.OS !== 'android') {
    return {
      status: 'error',
      message: 'In-app APK installation is supported on Android direct builds only.',
    };
  }

  const allowed = await canRequestPackageInstalls();
  if (!allowed) {
    return {
      status: 'permission_denied',
      message: "Allow 'Install unknown apps' for اقرأ in Android Settings to install this update.",
    };
  }

  // Authoritative check: verify downloaded APK signer directly against the
  // currently installed Android application's signing certificate.
  const installedSigner = await getInstalledSignerSha256();
  const effectiveExpectedSigner = installedSigner ?? params.expectedSignerSha256 ?? null;

  const archive = await inspectApkArchive(params.fileUri);
  if (archive) {
    if (
      installedSigner &&
      params.expectedSignerSha256 &&
      !verifySha256Digest(installedSigner, params.expectedSignerSha256)
    ) {
      deleteTempApkFile(params.fileUri);
      return {
        status: 'invalid',
        message: 'Manifest signing fingerprint does not match the installed app certificate.',
      };
    }

    const check = verifyApkArchiveMetadata({
      archive,
      installedVersionCode: params.installedVersionCode,
      expectedSignerSha256: effectiveExpectedSigner,
    });
    if (!check.ok) {
      deleteTempApkFile(params.fileUri);
      return { status: 'invalid', message: check.reason };
    }
  }

  return installApkViaPackageInstaller(params.fileUri);
}

export async function openInstallPermissionSettings(): Promise<boolean> {
  return openUnknownSourcesSettings();
}

export function getInstalledRuntimeInfo(): {
  runtimeVersion: string;
  channel: string | null;
  updateId: string | null;
  isOtaEnabled: boolean;
} {
  return {
    runtimeVersion: Updates.runtimeVersion ?? 'development-fingerprint',
    channel: Updates.channel ?? null,
    updateId: Updates.updateId ?? null,
    isOtaEnabled: Boolean(Updates.isEnabled),
  };
}
