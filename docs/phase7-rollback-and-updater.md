# Iqra — Unified Updater Security, Edge Deletion & Release-Readiness Audit

> **Status:** Release-readiness hardening implemented in code. **NOT published, NOT deployed, and production APK NOT built yet.**

## 1. Unified Updater Architecture & Security Guarantees
- **Native module:** [IqraInstallerModule.kt](file:///c:/Users/sahib/Desktop/Iqra/modules/iqra-installer/android/src/main/java/com/iqra/installer/IqraInstallerModule.kt) implements Android `PackageInstaller.Session` API (`MODE_FULL_INSTALL`), `canRequestPackageInstalls()`, `openUnknownSourcesSettings()`, `inspectApk()` (package ID, `versionCode`, signer SHA-256), and `STATUS_*` result handling.
- **Distribution separation:** [withIqraPackageInstaller.js](file:///c:/Users/sahib/Desktop/Iqra/plugins/withIqraPackageInstaller.js) adds `REQUEST_INSTALL_PACKAGES` **only** when `IQRA_DISTRIBUTION_MODE=direct`, and explicitly removes it on `play` builds.
- **Client checks (`updateService.ts`):**
  - Uses modern SDK 58 `expo-file-system` (`File`, `Paths`, `File.createDownloadTask`) — zero `expo-file-system/legacy` imports in Phase 7 services.
  - Enforces HTTPS + pinned trusted origin allowlist (`EXPO_PUBLIC_UPDATE_TRUSTED_ORIGINS`) + final redirect URL validation.
  - Enforces APK max size (`150 MB`), manifest `apkSizeBytes`, exact 64-char SHA-256 checksum, `com.iqra.app` package ID, monotonic `versionCode` (downgrades blocked), and optional signer certificate SHA-256 continuity.
  - **Silent OTA:** compatible `runtimeVersion` bundles stage silently via `fetchUpdateAsync()` and apply only on the next natural cold restart (never calls `reloadAsync()` mid-reading).
  - **Native update UX:** throttled startup/foreground check (6h cooldown, suppressed inside `/reader`); non-blocking banner (**Update Available · Changelog · Later · Update Now**) + Settings screen with **Pause / Resume / Cancel / Install Update / Open Install Settings**.

### Manifest Security & Honest Limitation
- Currently relies on **trusted-origin HTTPS** (pinned allowlist + redirect check) + **APK SHA-256** + **Android APK signing certificate continuity** (Android blocks mismatched signer upgrades natively).
- **Residual limitation:** Detached asymmetric manifest signing (e.g. Ed25519 signature verification via `manifestSignature`) is **not** enforced yet. Compromise of the update host could serve a downgrade-proofed manifest pointing to an older valid signed APK unless asymmetric manifest signing is added later.

## 2. Live Two-Account `delete-account` Edge Function Test Instructions
1. Deploy function: `supabase functions deploy delete-account`
2. Set server-only secrets (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) in Supabase project settings (never in client `.env`).
3. Create Test Account A and Test Account B; save a book/note/room under Account A.
4. **Negative tests (must fail cleanly):**
   - `POST /functions/v1/delete-account` with no `Authorization` header → expect HTTP `401`.
   - `POST` with Account B JWT and `{ "confirm": "wrong" }` → expect HTTP `400`.
   - `POST` with Account B JWT and `{ "confirm": "DELETE_MY_ACCOUNT", "user_id": "<account-A-id>" }` → must delete **ONLY Account B**, leaving **Account A** untouched.
5. **Idempotent retry:** repeat exact confirmed call for already-deleted user → expect HTTP `200 { "deleted": true, "alreadyDeleted": true }` (or `401` once JWT is revoked).

## 3. Release-Readiness Audit (No Secret Values Exposed)
- **CI workflow:** [.github/workflows/ci.yml](file:///c:/Users/sahib/Desktop/Iqra/.github/workflows/ci.yml) runs `typecheck`, `lint`, `npm test -- --ci`, `config:check`, `expo-doctor`, `fingerprint:check`, and now a dedicated `edge-functions` job (`deno check` + `deno test`).
- **EAS profiles (`eas.json`):** `development` (`developmentClient: true`, APK), `preview` (internal APK), `production` (APK, `autoIncrement: false`, `IQRA_DISTRIBUTION_MODE=direct`). **Note:** No explicit `channel` key is yet configured on `eas.json` profiles (`production` / `preview`) — add channels when enabling EAS Update hosting.
- **Runtime fingerprint:** `runtimeVersion: { "policy": "fingerprint" }` in `app.config.ts`.
- **Android signing config:** No `android/` directory yet (CNG managed); **0** `.keystore`/`.jks` files in repo. Configure production keystore externally before building a signed APK.
- **GitHub/EAS secret names needed later (do NOT commit values):** `EXPO_TOKEN`, `SUPABASE_ACCESS_TOKEN`, Android keystore credentials (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`), and Supabase server secrets (`SUPABASE_SERVICE_ROLE_KEY`).
- **Native rebuild requirement:** Adding `modules/iqra-installer/` + `expo-intent-launcher` + `withIqraPackageInstaller.js` **requires a new Development Build / Release APK** to test on-device `PackageInstaller` sessions (not testable inside Expo Go).

## 4. Physical Release-Build Verification Checklist
- [ ] Build signed `direct` release APK with production keystore and verify `REQUEST_INSTALL_PACKAGES` is present (`play` variant must omit it).
- [ ] Measure cold launch (`<3s`), warm launch (`<1.5s`), nav (`<300ms`), PDF first page (`<500ms`), 60 FPS scroll, memory, and battery on mid-range Android phone + tablet.
- [ ] Test silent OTA staging (confirm no mid-reading reload; new JS loads on next cold restart).
- [ ] Test native APK update: unknown-sources denied → Settings recovery → download progress/pause/resume/cancel → SHA-256 mismatch rejection → valid signed APK install preserving SQLite books/notes/API keys.
- [ ] Test `delete-account` Edge Function live with two accounts + offline failure preserving local data.
- [ ] Test opt-in crash sink against a live HTTPS collector endpoint and verify zero PII/keys/book content.
