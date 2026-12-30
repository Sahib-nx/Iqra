# Iqra Phase 8 — GitHub Actions, EAS & Unified In-App Update Automation

> **Status:** Workflows, scripts, config, and updater integration implemented locally. **NOT committed, pushed, built, or published yet.**

## 1. Workflow Architecture (`.github/workflows/`)

| Workflow | Trigger | Runner Strategy | Purpose |
| :--- | :--- | :--- | :--- |
| [ci.yml](file:///c:/Users/sahib/Desktop/Iqra/.github/workflows/ci.yml) | Push / PR to `main` or `master` | GitHub runner (npm cache, concurrency cancel) | `workflows:validate`, `typecheck`, `lint`, `jest --ci`, `config:check`, `expo-doctor`, `fingerprint:check`, and Deno Edge Function checks. **Zero Android builds, zero releases.** |
| [release-ota.yml](file:///c:/Users/sahib/Desktop/Iqra/.github/workflows/release-ota.yml) | Manual `workflow_dispatch` only | GitHub runner → `eas update` | Publishes or rolls back compatible JS/asset OTA updates for `preview` or `production` channel. **Never auto-releases on ordinary commits.** |
| [release-android-apk.yml](file:///c:/Users/sahib/Desktop/Iqra/.github/workflows/release-android-apk.yml) | Manual `workflow_dispatch` only | Preflight + **EAS remote Android build** → GitHub Release | Enforces `versionCode` monotonicity & native fingerprint change, builds signed APK (`direct`) or AAB (`play`) on EAS, generates `update-manifest.json` + `SHA256SUMS.txt`, and publishes to GitHub Releases only when `publish_github_release=true`. |

All actions are pinned (`actions/checkout@v5`, `actions/setup-node@v6`, `expo/expo-github-action@v9`, `softprops/action-gh-release@v3`, `actions/upload-artifact@v4`, `denoland/setup-deno@v2`). No secrets are interpolated inside shell `run:` blocks.

---

## 2. Required Secrets & Variables (Names Only — Never Commit Values)

### GitHub Repository / Environment Secrets (`Settings → Secrets and variables → Actions`)
- `EXPO_TOKEN` — Expo access token for `eas build`, `eas update`, and `eas update:rollback`.
- *(Optional, managed by EAS Credentials)* Android keystore is stored in **EAS Credentials** (recommended) so GitHub never handles raw keystore binaries. If you ever switch to local CI signing, store `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` as GitHub Environment secrets.

### GitHub Repository / Environment Variables (Non-secret)
- `EXPO_PUBLIC_EAS_PROJECT_ID` — UUID from `eas init` (enables silent EAS Update in `app.config.ts`).
- `EXPO_PUBLIC_SUPABASE_URL` — Supabase project URL.
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — Public anon/publishable key only (never service-role).
- `EXPO_PUBLIC_EXPECTED_SIGNER_SHA256` — Public SHA-256 fingerprint of the release APK signing certificate, as 64 hexadecimal characters (colon-separated `apksigner` format is accepted and normalized) (**CI/manifest parity check only** — NOT baked into `app.config.ts`, so signer config never invalidates OTA fingerprints; Android runtime verifies directly against `IqraInstallerModule.getInstalledSignerSha256()`).
- `EXPO_PUBLIC_UPDATE_MANIFEST_URL` — Production stable manifest URL: `https://github.com/<OWNER>/<REPO>/releases/latest/download/update-manifest.json`.
- `EXPO_PUBLIC_PREVIEW_MANIFEST_URL` — Isolated preview manifest URL (must point to `update-manifest-preview.json`, never production `update-manifest.json`).
- `EXPO_PUBLIC_UPDATE_TRUSTED_ORIGINS` — Optional override; defaults to `https://github.com,https://objects.githubusercontent.com,https://release-assets.githubusercontent.com`.

### Supabase Server-Only Secrets (Dashboard → Edge Functions)
- `SUPABASE_SERVICE_ROLE_KEY` — Never put in GitHub client vars, `app.config.ts`, or `.env`.

### Distribution Separation (`eas.json`)
- `preview` / `production` → `IQRA_DISTRIBUTION_MODE=direct`, Android APK, includes `REQUEST_INSTALL_PACKAGES`.
- `production-play` → `IQRA_DISTRIBUTION_MODE=play`, Android AAB (`app-bundle`), **explicitly strips `REQUEST_INSTALL_PACKAGES`** via [withIqraPackageInstaller.js](file:///c:/Users/sahib/Desktop/Iqra/plugins/withIqraPackageInstaller.js).

---

## 3. Update & Rollback Mechanics

### Minor Updates (JS/Assets Only — Silent OTA)
- `app.config.ts` sets `runtimeVersion: { policy: 'fingerprint' }` and, when `EXPO_PUBLIC_EAS_PROJECT_ID` is set, enables `updates.enabled: true` with `checkAutomatically: 'ON_LOAD'` and `fallbackToCacheTimeout: 0`.
- Compatible updates download silently in the background via EAS Update (or `stageCompatibleOtaSilently()`).
- **No popup, no forced reload, never interrupts active reading.** Changes apply on the next natural cold restart.
- **Rollback:** Run `Release OTA Update (EAS)` with `action: rollback`, `channel: production`, and `rollback_target: embedded` (runs official non-interactive `eas update:roll-back-to-embedded --force-end-active-rollout --non-interactive`) or a previous EAS update group ID (`eas update:republish`).

### Major Updates (Native Fingerprint Change — In-App APK)
- `release-android-apk.yml` compares the computed `@expo/fingerprint` hash and `versionCode` against `releases/latest/download/update-manifest.json`.
- Refuses downgrades (`newCode <= prev.versionCode`) and blocks unnecessary rebuilds when the fingerprint has not changed (unless `force_rebuild=true`).
- Downloads the signed APK from EAS, computes exact byte size and SHA-256 via [generate-update-manifest.mjs](file:///c:/Users/sahib/Desktop/Iqra/scripts/generate-update-manifest.mjs), and publishes `iqra-<version>-code<code>.apk`, `update-manifest.json`, and `SHA256SUMS.txt` to GitHub Releases.
- Inside the app, `UpdatePromptBanner` (suppressed in `/reader`) and `UpdateSettingsSection` handle **Update Available → Update Now → progress/pause/resume/cancel/retry → HTTPS + redirect + size + SHA-256 + package ID + versionCode + signer verification → Install Update** via Android `PackageInstaller.Session` with explicit OS confirmation. Existing SQLite books, notes, and SecureStore keys are preserved.

### Manifest Security Note
- Verified today: pinned HTTPS origin allowlist + GitHub redirect origin validation + exact size + SHA-256 + package ID (`com.iqra.app`) + monotonic `versionCode` + signing cert SHA-256 continuity.
- **Residual limit:** Detached asymmetric Ed25519 manifest signing is not yet enforced; host compromise is mitigated by Android's native signature check on upgrade and the pinned `EXPO_PUBLIC_EXPECTED_SIGNER_SHA256`.

---

## 4. First Baseline Release & Update Test Plan

### A. Signing Bootstrap & First Baseline Release (One-Time Setup)
1. Approve and commit Phases 3–8 locally (do not commit `.env.local`), then push to GitHub.
2. Run `eas init` (creates/links project) and `eas credentials -p android` **BEFORE** the baseline release to establish the permanent EAS Android signing keystore. Back it up safely offline!
3. Record `EXPO_PUBLIC_EAS_PROJECT_ID` and the keystore's public SHA-256 fingerprint (`EXPO_PUBLIC_EXPECTED_SIGNER_SHA256`).
4. Create GitHub Environments (`preview`, `production`) with required reviewer approval on `production`.
5. Add `EXPO_TOKEN` secret and the `EXPO_PUBLIC_*` variables listed in Section 2 (keep `EXPO_PUBLIC_PREVIEW_MANIFEST_URL` isolated from `EXPO_PUBLIC_UPDATE_MANIFEST_URL`).
6. Run **Release Android Native APK** (`profile: production`, `version_name: 0.1.0`, `version_code: 1`, `publish_github_release: true`).
7. Install `iqra-0.1.0-code1.apk` on your physical Android phone and tablet. Import a book, create a note, bookmark, and save a Gemini BYOK key.
8. Verify **OTA fingerprint parity:** `release-ota.yml` checks that the current `@expo/fingerprint` hash matches `update-manifest.json`'s `runtimeVersion` before publishing. Because `EXPO_PUBLIC_EXPECTED_SIGNER_SHA256` is NOT baked into `app.config.ts`, updating it never invalidates OTA compatibility.

### B. Minor (OTA) Update & Rollback Test Plan
1. Make a harmless JS-only change (e.g., Settings caption tweak); confirm `npx @expo/fingerprint fingerprint:generate` matches `code 1`.
2. Run **Release OTA Update (EAS)** (`action: publish`, `channel: production`).
3. Open Iqra, read a page actively — verify **zero popup and zero interruption/reload**.
4. Force-close and reopen Iqra once (downloads silently), then cold-restart once more → verify the updated JS appears and all data remains intact.
5. Run **Release OTA Update (EAS)** (`action: rollback`, `channel: production`, `rollback_target: embedded`) and repeat two cold restarts → verify rollback succeeds cleanly.

### C. Major (Native APK) Update Test Plan
1. Make a real native change (or set `force_rebuild: true` for a staging test) so `@expo/fingerprint` changes.
2. Run **Release Android Native APK** (`profile: production`, `version_name: 0.2.0`, `version_code: 2`, `publish_github_release: true`).
3. Open the installed `v0.1.0 (code 1)` app → confirm **Update Available · v0.2.0** banner appears on Home (never inside `/reader`).
4. Test **Later**, then open **Settings → App Updates → Update Now**.
5. Test **Pause → Resume**, **Cancel** (verify temp APK deleted), and **Retry** on error/offline.
6. Complete download → verify SHA-256 check passes → tap **Install Update** → test unknown-sources prompt recovery → confirm Android OS installer dialog → launch `v0.2.0 (code 2)`.
7. Verify **books, highlights, notes, bookmarks, reading position, Knowledge Vault, and Gemini BYOK key** are all preserved without uninstalling or visiting GitHub.
