#!/usr/bin/env node
/**
 * Generates and validates an Iqra `update-manifest.json` from a signed Android APK.
 * Zero external dependencies (uses built-in Node crypto/fs/path).
 *
 * Usage:
 *   node scripts/generate-update-manifest.mjs \
 *     --version-name 0.2.0 \
 *     --version-code 2 \
 *     --runtime-version <fingerprint> \
 *     --apk-path ./dist/iqra-0.2.0-code2.apk \
 *     --apk-url https://github.com/<owner>/<repo>/releases/download/v0.2.0/iqra-0.2.0-code2.apk \
 *     --expected-signer-sha256 <64-hex> \
 *     --release-notes "Summary of changes" \
 *     --out ./dist/update-manifest.json
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const EXPECTED_PACKAGE_ID = 'com.iqra.app';
export const MAX_APK_BYTES = 150 * 1024 * 1024;
export const DEFAULT_TRUSTED_ORIGINS = [
  'https://github.com',
  'https://objects.githubusercontent.com',
  'https://release-assets.githubusercontent.com',
];

const SHA256_RE = /^[a-f0-9]{64}$/i;

export function normalizeSignerSha256(value) {
  if (value === undefined || value === null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const normalized = raw.replace(/:/g, '').toLowerCase();
  if (!SHA256_RE.test(normalized)) {
    throw new Error('expectedSignerSha256 must be a 64-character hex SHA-256 digest.');
  }
  return normalized;
}

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      args[key] = 'true';
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

export function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return {
    sha256: hash.digest('hex').toLowerCase(),
    sizeBytes: buf.byteLength,
  };
}

export function buildUpdateManifest(input) {
  const versionName = String(input.versionName ?? '').trim();
  const versionCode = Number(input.versionCode);
  const runtimeVersion = String(input.runtimeVersion ?? '').trim();
  const channel = String(input.channel ?? '').trim().toLowerCase();
  const packageId = String(input.packageId ?? EXPECTED_PACKAGE_ID).trim();
  const apkUrl = String(input.apkUrl ?? '').trim();
  const releaseNotes = String(input.releaseNotes ?? '').trim();
  const isMandatory = input.isMandatory === true || input.isMandatory === 'true';
  const expectedSignerSha256 = normalizeSignerSha256(input.expectedSignerSha256);
  const trustedOrigins =
    Array.isArray(input.trustedOrigins) && input.trustedOrigins.length > 0
      ? input.trustedOrigins.map((o) => String(o).trim().toLowerCase()).filter(Boolean)
      : DEFAULT_TRUSTED_ORIGINS;

  if (!versionName) {
    throw new Error('versionName is required.');
  }
  if (!Number.isInteger(versionCode) || versionCode < 1) {
    throw new Error(`versionCode must be a positive integer (got ${String(input.versionCode)}).`);
  }
  if (!runtimeVersion) {
    throw new Error('runtimeVersion fingerprint is required.');
  }
  if (channel !== 'preview' && channel !== 'production') {
    throw new Error(`channel must be "preview" or "production" (got ${String(input.channel)}).`);
  }
  if (packageId !== EXPECTED_PACKAGE_ID) {
    throw new Error(`packageId must be ${EXPECTED_PACKAGE_ID} (got ${packageId}).`);
  }
  if (input.previousVersionCode !== undefined && input.previousVersionCode !== null) {
    const prev = Number(input.previousVersionCode);
    if (Number.isInteger(prev) && versionCode <= prev) {
      throw new Error(
        `versionCode (${versionCode}) must be strictly greater than previous release (${prev}).`
      );
    }
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(apkUrl);
  } catch {
    throw new Error(`apkUrl is not a valid URL: ${apkUrl}`);
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`apkUrl must use HTTPS (got ${parsedUrl.protocol}).`);
  }
  if (!input.allowCustomOrigin && !trustedOrigins.includes(parsedUrl.origin.toLowerCase())) {
    throw new Error(
      `apkUrl origin (${parsedUrl.origin}) is not in trusted origins: ${trustedOrigins.join(', ')}`
    );
  }

  if (channel === 'preview' && parsedUrl.pathname.endsWith('/update-manifest.json')) {
    throw new Error('Preview channel manifests must not target the production update-manifest.json path.');
  }
  const apkPath = path.resolve(String(input.apkPath ?? ''));
  if (!fs.existsSync(apkPath)) {
    throw new Error(`APK file not found: ${apkPath}`);
  }

  const { sha256, sizeBytes } = sha256File(apkPath);
  if (sizeBytes < 1) {
    throw new Error('APK file is empty.');
  }
  if (sizeBytes > MAX_APK_BYTES) {
    throw new Error(`APK exceeds max allowed size (${sizeBytes} > ${MAX_APK_BYTES} bytes).`);
  }

  return {
    versionName,
    versionCode,
    runtimeVersion,
    channel,
    packageId,
    apkUrl: parsedUrl.toString(),
    apkSha256: sha256,
    apkSizeBytes: sizeBytes,
    expectedSignerSha256,
    releaseNotes,
    publishedAt: input.publishedAt ? String(input.publishedAt) : new Date().toISOString(),
    isMandatory,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const trustedRaw = args['trusted-origins'] ?? process.env.EXPO_PUBLIC_UPDATE_TRUSTED_ORIGINS ?? '';
  const trustedOrigins = trustedRaw
    ? trustedRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : DEFAULT_TRUSTED_ORIGINS;

  const manifest = buildUpdateManifest({
    versionName: args['version-name'],
    versionCode: args['version-code'],
    previousVersionCode:
      args['previous-version-code'] !== undefined ? Number(args['previous-version-code']) : null,
    runtimeVersion: args['runtime-version'],
    channel: args.channel ?? 'production',
    packageId: args['package-id'] ?? EXPECTED_PACKAGE_ID,
    apkPath: args['apk-path'],
    apkUrl: args['apk-url'],
    expectedSignerSha256: args['expected-signer-sha256'] ?? null,
    releaseNotes: args['release-notes'] ?? '',
    isMandatory: args.mandatory === 'true',
    trustedOrigins,
    allowCustomOrigin: args['allow-custom-origin'] === 'true',
  });

  const outPath = path.resolve(args.out ?? 'update-manifest.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  if (args['checksums-out']) {
    const sumPath = path.resolve(args['checksums-out']);
    const apkFileName = path.basename(path.resolve(args['apk-path']));
    fs.writeFileSync(sumPath, `${manifest.apkSha256}  ${apkFileName}\n`, 'utf8');
  }

  console.log(
    `Generated manifest: ${outPath} (v${manifest.versionName}, code=${manifest.versionCode}, size=${manifest.apkSizeBytes}, sha256=${manifest.apkSha256.slice(0, 12)}...)`
  );
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  try {
    main();
  } catch (err) {
    console.error(`Manifest generation failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
