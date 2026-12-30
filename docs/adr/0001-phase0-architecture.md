# ADR-0001: Phase 0 Technical & Architecture Foundation

- **Status:** Accepted for Phase 0 Foundation (provisional release/distribution choices noted below)
- **Date:** 2026-12-30
- **Source of Truth:** `Iqra_Product_and_Engineering_Specification_v1.docx` (v1.0) and `AGENTS.md`

---

## 1. Context

Iqra is a mobile-first, tablet-first Islamic reading and learning companion supporting digital PDF/EPUB books, physical-book companion mode, contextual BYOK AI explanations (Gemini primary, NVIDIA conditional secondary), voice workflows (English/Urdu/Arabic awareness), collaborative reading rooms, and a Knowledge Vault.

Before Phase 1 feature implementation begins, Phase 0 establishes a minimal, strictly typed, fast, testable, and privacy-safe Expo foundation without implementing product features, database schemas, AI providers, or production release pipelines.

---

## 2. Selected Framework & Verified Versions

Versions verified against the npm registry and official Expo `default@sdk-58` template on 2026-12-30:

| Dependency / Runtime | Version | Notes |
| :--- | :--- | :--- |
| Node.js (host) | `v26.14.0` | Matches Expo SDK 58 `engines.node`: `^22.13.0 \|\| ^24.3.0 \|\| ^26.0.0 \|\| >=27.0.0` |
| Package manager | `npm 11.21.3` | Standard `package-lock.json` lockfile |
| `expo` | `~58.1.5` | Latest stable Expo SDK (SDK 59 is beta) |
| `react` | `19.3.0` | Bundled with SDK 58 |
| `react-dom` | `19.3.0` | Pinned to match `react` (prevents peer mismatch with `expo-router`) |
| `react-native` | `0.88.2` | New Architecture always enabled in SDK 58 (no `newArchEnabled` flag in `ExpoConfig`) |
| `typescript` | `~6.0.3` | Strict mode + `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch` |
| `expo-router` | `~58.1.2` | File-based routing under `src/app/` with `typedRoutes: true` |
| `expo-dev-client` | `~58.0.23` | Local Development Build workflow |
| `expo-updates` | `~58.0.25` | Installed for native compatibility/fingerprint configuration only; OTA publishing **disabled** in Phase 0 |
| `react-native-safe-area-context` | `~5.11.1` | Safe-area handling for phones and tablets |
| `react-native-screens` | `~4.31.0` | Native screen primitives |

Out-of-scope dependencies intentionally **omitted** from Phase 0: SQLite (`expo-sqlite`), Supabase (`@supabase/supabase-js`), secure storage (`expo-secure-store`), PDF/EPUB renderers, audio/ASR/TTS packages, AI SDKs, Cloudinary, and extra UI component kits.

**Provisional app identity:** Android package `com.iqra.app`, iOS bundle identifier `com.iqra.app`, URL scheme `iqra`. Confirm before public distribution.

---

## 3. Navigation & Folder Structure

```text
Iqra/
├── AGENTS.md
├── Iqra_Product_and_Engineering_Specification_v1.docx
├── app.config.ts               # Dynamic config (fingerprint policy, provisional IDs)
├── eas.json                    # Local dev / preview / production profiles (not run in Phase 0)
├── eslint.config.js            # ESLint flat config aligned with Expo
├── jest.config.js              # Unit test runner config
├── .env.example                # Public non-secret placeholders only
├── .github/workflows/ci.yml    # Lint, typecheck, test, Expo config/compatibility checks
├── docs/adr/
│   └── 0001-phase0-architecture.md
├── src/
│   ├── app/                    # Thin Expo Router routes only
│   │   ├── _layout.tsx         # Root layout, theme, adaptive shell, startup/nav perf marks
│   │   ├── index.tsx           # Home placeholder (+ RTL baseline preview)
│   │   ├── library.tsx         # Library placeholder
│   │   ├── rooms.tsx           # Rooms placeholder
│   │   ├── knowledge.tsx       # Knowledge Vault placeholder
│   │   └── settings.tsx        # Theme toggle, shell diagnostics, future updates notice
│   ├── components/             # Minimal token-driven, accessible primitives
│   ├── core/                   # Public env reader, redacted logger, privacy-safe perf tracker
│   ├── navigation/             # Route metadata and active route matcher
│   └── theme/                  # Semantic tokens (light/dark), breakpoints, RTL helpers
└── __tests__/                  # Unit tests (breakpoints, RTL, logger, perf, routes)
```

### Responsive Layout & RTL Decisions
- Breakpoints derive strictly from **available window width** (`useWindowDimensions()`), never device model names:
  - `compact` (`< 600 dp`): phone bottom tab navigation, single-column layout.
  - `medium` (`600–839 dp`): side navigation rail (`84 dp`), centered reading measure capped at `680 dp`.
  - `expanded` (`>= 840 dp`): side navigation rail (`84 dp`, expanding to `220 dp` with inline labels at `>= 1024 dp`), multi-column ready layout capped at `960 dp`.
- `orientation: "default"` enables portrait and landscape across phones and tablets.
- RTL helpers (`src/theme/rtl.ts`) use logical `paddingStart`/`paddingEnd`, explicit `writingDirection` for Urdu (`ur`) and Arabic (`ar`), trailing-edge borders that flip in RTL, and extra vertical line-height factors for Urdu (`1.35x`) and Arabic (`1.25x`) script clarity.

---

## 4. Local-First Data Boundaries (Future Phases)

- **Phase 0 status:** No database tables, migrations, file imports, or Supabase client code exist yet.
- **Target boundary (Phase 1+):**
  - Local SQLite (`expo-sqlite`) owns structured offline-first reading state, progress, bookmarks, notes, and the sync outbox.
  - Current official Expo/Supabase React Native guidance favors `expo-sqlite/localStorage/install` over legacy `AsyncStorage` for Supabase Auth session persistence; adopt this in Phase 1 unless docs change.
  - Original PDF/EPUB files stay in app-managed local storage via OS document picker (`expo-file-system` + `expo-document-picker`); never auto-upload whole user libraries.
  - Navigation transitions must remain synchronous and never await remote network calls.

---

## 5. Future Supabase & BYOK Boundaries

- **Supabase (Phase 1+):**
  - Use a typed repository layer (`src/data/`) — screens must never issue ad hoc Supabase queries.
  - Mandatory Row Level Security (RLS) on every exposed table with negative two-account tests.
  - Only the publishable/anon key may appear in client env (`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`). Never bundle service-role keys.
- **BYOK AI & Voice (Phases 2–3):**
  - User-supplied Gemini (primary) and NVIDIA (conditional fallback) API keys must be stored **only** in OS secure storage (`expo-secure-store` with `configureAndroidBackup: true` so keys are not backed up without Android Keystore decryption material).
  - Never persist API keys in SQLite, AsyncStorage, Supabase plaintext tables, logs, analytics, or crash reports.
  - Direct client-to-provider HTTPS calls expose a residual threat on compromised/rooted devices; document this clearly to users.
  - Treat book/OCR text as untrusted input against prompt injection.
  - Keep Urdu ASR as an open benchmark (NVIDIA single-language NIMs do not list Urdu natively; verify `whisper-large-v3` NIM and Gemini transcription script constraints in Phase 3).
- **Cloudinary:** Upload signatures must be generated server-side (Edge Function). Never bundle `api_secret`.

---

## 6. Development Build Workflow

1. Build and install **one** local Android Expo Development Build early (`npm run android` / `npx expo run:android`) once JDK 17 and Android SDK are verified on the host.
2. Run daily JS/TS/UI development via `npx expo start --dev-client` with Fast Refresh.
3. Rebuild the native Development Build **only** when native dependencies, config plugins, permissions, or SDK/runtime versions change.
4. No automatic APK builds, commits, pushes, or cloud deployments after each phase. Human approval is required before commits, pushes, or production builds.

---

## 7. Fingerprint-Based OTA Compatibility & Unified Update Interface

- `app.config.ts` configures `runtimeVersion: { policy: 'fingerprint' }`, backed by `@expo/fingerprint` hashing native code, config plugins, and native dependencies.
- **Current status:** `updates.enabled` is `false` and `updates.checkAutomatically` is `'NEVER'`. **No OTA publishing, update hosting, or APK installation is implemented in Phase 0.**
- **Planned future requirement (not yet implemented):**
  - One unified in-app update interface in Settings (and non-blocking notice banner) for both major and minor releases.
  - Routing is determined by **native runtime fingerprint compatibility**, not major/minor version labels:
    - Matching `runtimeVersion` → compatible OTA update via `expo-updates`.
    - Different `runtimeVersion` / higher `versionCode` → native binary update path.

---

## 8. Direct Android APK Distribution Assumptions

- Provisional `IQRA_DISTRIBUTION_MODE=direct` assumes sideloaded / direct APK releases (not Google Play) for the unified in-app native updater using Android's `PackageInstaller` session API (`REQUEST_INSTALL_PACKAGES` permission, HTTPS download, SHA-256 integrity verification, matching signing key, explicit user confirmation).
- **Policy constraint:** Google Play restricts `REQUEST_INSTALL_PACKAGES`. If Iqra later ships on Google Play, `distributionMode=play` must omit `REQUEST_INSTALL_PACKAGES` and delegate native updates to Google Play In-App Updates behind the same UI interface.
- Android 15–17 enhanced confirmation / sideloading rules must be validated on physical devices before declaring the updater production-ready.

---

## 9. Security Risks & Unresolved Release-Performance Gate

### Key Risks
1. **Host toolchain gap:** Local environment has Temurin **JDK `25.0.5.1 LTS`** (`JAVA_HOME`) and **no Android Studio, Android SDK, `ANDROID_HOME`, `ANDROID_SDK_ROOT`, or `adb`**. Direct inspection of `node_modules/@react-native/gradle-plugin` (RN `0.88.2`) shows **Gradle `9.4.1`**, **AGP `9.2.1`**, **Kotlin `2.2.0`**, and **`kotlin { jvmToolchain(17) }`** (`targetCompatibility = VERSION_11`). While Gradle `9.4.1` supports running on Java `17–27` (so JDK 25 can run the daemon), AGP `9.2.1`'s official baseline is JDK `17` and the RN Gradle plugin requests a JDK `17` Kotlin toolchain. Side-by-side JDK 17 + Android Studio/SDK installation requires explicit human approval before modifying host settings.
2. **Transitive `npm audit` advisories (Phase 0 baseline):** `npm audit --json` reports `24` entries (`4` high, `20` moderate, `0` critical), all traceable to 3 upstream advisories in dev/CLI tooling (`parse5` → `jsdom`/`@types/jsdom`/`jest-environment-jsdom` → `jest-expo`; `glob` → `test-exclude`/`babel-plugin-istanbul`/`jest`; `minimatch` → `@expo/fingerprint` → `expo`). None execute inside the mobile runtime bundle, and no safe non-breaking automatic fix exists (`npm audit fix --force` would downgrade `expo` to SDK 52 and `jest-expo` to `47`). Track upstream patches without forcing breaking downgrades.
3. **Secret exposure:** Mitigated in Phase 0 by strict `.gitignore`, placeholder-only `.env.example`, and `src/core/logger.ts` redaction. Still requires secret-scanning discipline prior to every commit.
4. **Update integrity (future):** Native APK updater must enforce HTTPS, SHA-256 digest verification, monotonic `versionCode`, and signature continuity.
5. **Provisional identifiers:** `com.iqra.app` and `iqra://` must be confirmed before store/release signing.

### Unresolved Release-Performance Gate
- Phase 0 includes `src/core/perf.ts`, recording startup and navigation marks with `isDevelopmentBuild: __DEV__` and zero personal/content data.
- **Development Build timings are NOT release benchmarks.** True cold/warm launch, navigation-to-interactive, scroll FPS, and memory measurements from Section 6 of the specification **must** be collected on physical Android phone and tablet hardware using release builds (Hermes + R8) before declaring release performance gates met.
