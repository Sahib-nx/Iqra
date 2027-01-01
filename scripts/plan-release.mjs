#!/usr/bin/env node
/**
 * Automatically determines whether a push to `main` requires:
 *   - `ota`:        runtime fingerprint matches the latest production release binary
 *                   -> publish silent Expo OTA update (zero APK build)
 *   - `native_apk`: runtime fingerprint differs (or no baseline release exists yet)
 *                   -> build signed Android APK with auto-incremented versionCode,
 *                      generate update-manifest.json, and publish GitHub Release
 *
 * Fails closed (non-zero exit) if the live manifest endpoint returns an unexpected
 * HTTP error or malformed JSON — never guesses and risks shipping an incompatible update.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:[.-][0-9A-Za-z.-]+)?$/;

export function parseSemver(raw) {
  const m = SEMVER_RE.exec(String(raw ?? '').trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  return pa.patch - pb.patch;
}

export function bumpMinorVersion(raw) {
  const p = parseSemver(raw);
  if (!p) return '0.2.0';
  return `${p.major}.${p.minor + 1}.0`;
}

export function sanitizeReleaseNotes(raw, fallback = 'Performance, stability, and reading improvements.') {
  const cleaned = String(raw ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 6)
    .join('\n')
    .slice(0, 600);
  return cleaned || fallback;
}

/**
 * Pure release-mode decision engine (unit-tested in __tests__/auto-release.test.ts).
 */
export function computeReleasePlan(params) {
  const currentFingerprint = String(params.currentFingerprint ?? '').trim();
  const packageVersion = String(params.packageVersion ?? '0.1.0').trim();
  const previousManifest = params.previousManifest ?? null;
  const commitNotes = sanitizeReleaseNotes(params.commitNotes);
  const allowNativeBuild =
    typeof params.allowNativeBuild === 'boolean'
      ? params.allowNativeBuild
      : /\[build-apk\]/i.test(String(params.commitNotes ?? ''));

  if (!currentFingerprint) {
    throw new Error('currentFingerprint is required to compute release plan.');
  }
  if (!parseSemver(packageVersion)) {
    throw new Error(`package.json version is not valid semver: ${packageVersion}`);
  }

  // First baseline release (no previous production manifest published yet)
  if (!previousManifest) {
    const versionCode = 1;
    return {
      mode: 'native_apk',
      reason: 'No previous production release manifest found — building baseline APK.',
      versionName: packageVersion,
      versionCode,
      runtimeFingerprint: currentFingerprint,
      apkTag: `v${packageVersion}-code${versionCode}`,
      apkFilename: `iqra-${packageVersion}-code${versionCode}.apk`,
      releaseNotes: commitNotes,
      previousVersionCode: null,
      previousFingerprint: null,
    };
  }

  const prevCode = Number(previousManifest.versionCode);
  const prevVersion = String(previousManifest.versionName ?? '0.1.0').trim();
  const prevFp = String(previousManifest.runtimeVersion ?? '').trim();

  if (!Number.isInteger(prevCode) || prevCode < 1 || !prevFp) {
    throw new Error('Latest production update-manifest.json is missing versionCode or runtimeVersion.');
  }

  if (previousManifest.channel && previousManifest.channel !== 'production') {
    throw new Error(
      `Channel isolation error: latest manifest channel is "${previousManifest.channel}", expected "production".`
    );
  }

  // Compatible JS/TS/UI/assets change -> silent OTA update (never rebuild APK!)
  if (currentFingerprint === prevFp) {
    return {
      mode: 'ota',
      reason: `Runtime fingerprint matches live production binary (${prevFp.slice(0, 12)}) — publishing silent OTA update.`,
      versionName: prevVersion,
      versionCode: prevCode,
      runtimeFingerprint: currentFingerprint,
      apkTag: null,
      apkFilename: null,
      releaseNotes: commitNotes,
      previousVersionCode: prevCode,
      previousFingerprint: prevFp,
    };
  }

  // Native change detected -> auto-increment versionCode and bump semver safely,
  // but require explicit `[build-apk]` opt-in in the commit message so pushes never
  // burn scarce monthly EAS Android builds accidentally.
  const nextVersionCode = prevCode + 1;
  const nextVersionName =
    compareSemver(packageVersion, prevVersion) > 0
      ? packageVersion
      : bumpMinorVersion(prevVersion);

  if (!allowNativeBuild) {
    return {
      mode: 'native_apk_blocked',
      reason: `Native runtime fingerprint changed (${prevFp.slice(0, 12)} -> ${currentFingerprint.slice(0, 12)}). Skipped automatic APK build for safety — add [build-apk] to your commit message when you actually want to build v${nextVersionName} (code ${nextVersionCode}).`,
      versionName: nextVersionName,
      versionCode: nextVersionCode,
      runtimeFingerprint: currentFingerprint,
      apkTag: `v${nextVersionName}-code${nextVersionCode}`,
      apkFilename: `iqra-${nextVersionName}-code${nextVersionCode}.apk`,
      releaseNotes: commitNotes,
      previousVersionCode: prevCode,
      previousFingerprint: prevFp,
    };
  }

  return {
    mode: 'native_apk',
    reason: `Native runtime fingerprint changed (${prevFp.slice(0, 12)} -> ${currentFingerprint.slice(0, 12)}) and [build-apk] approved — building signed APK.`,
    versionName: nextVersionName,
    versionCode: nextVersionCode,
    runtimeFingerprint: currentFingerprint,
    apkTag: `v${nextVersionName}-code${nextVersionCode}`,
    apkFilename: `iqra-${nextVersionName}-code${nextVersionCode}.apk`,
    releaseNotes: commitNotes,
    previousVersionCode: prevCode,
    previousFingerprint: prevFp,
  };
}

export async function fetchPreviousProductionManifest(manifestUrl, fetchImpl = fetch) {
  const res = await fetchImpl(manifestUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(
      `Cannot determine release mode safely: manifest endpoint returned HTTP ${res.status}.`
    );
  }
  return res.json();
}

function appendOutputs(outFile, plan) {
  if (!outFile) return;
  const delimiter = `NOTES_${Date.now()}`;
  const lines = [
    `mode=${plan.mode}`,
    `reason=${plan.reason}`,
    `version_name=${plan.versionName}`,
    `version_code=${plan.versionCode}`,
    `runtime_fingerprint=${plan.runtimeFingerprint}`,
    `apk_tag=${plan.apkTag ?? ''}`,
    `apk_filename=${plan.apkFilename ?? ''}`,
    `previous_version_code=${plan.previousVersionCode ?? ''}`,
    `release_notes<<${delimiter}`,
    plan.releaseNotes,
    delimiter,
  ];
  fs.appendFileSync(outFile, `${lines.join('\n')}\n`, 'utf8');
}

async function main() {
  const manifestUrl = process.env.LATEST_MANIFEST_URL ?? '';
  const currentFingerprint = process.env.CURRENT_FINGERPRINT ?? '';
  const commitNotes = process.env.COMMIT_NOTES ?? '';
  const pkgPath = path.resolve('package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  if (!manifestUrl) {
    throw new Error('LATEST_MANIFEST_URL env var is required.');
  }
  const previousManifest = await fetchPreviousProductionManifest(manifestUrl);
  const plan = computeReleasePlan({
    currentFingerprint,
    packageVersion: pkg.version,
    previousManifest,
    commitNotes,
  });

  appendOutputs(process.env.GITHUB_OUTPUT, plan);
  console.log(JSON.stringify(plan, null, 2));
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  main().catch((err) => {
    console.error(`Release planner failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
