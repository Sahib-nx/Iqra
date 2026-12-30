# Iqra v0.1.0 — Phase 7 Release Notes (Release Candidate Preparation — NOT Released)

> **Status:** Hardening & preparation complete. **NOT approved for public release yet.** See Release Blockers below.

## Summary of Capabilities (Phases 0–6 + 5.5 + Unified AI Router + Phase 7)
- **Local-First Library & Reader:** PDF (offline PDF.js + persistent highlights), EPUB (offline CFI 1.1 + embedded images + Urdu Nastaliq/Naskh static fonts), and Physical-Book Companion (chapter/page tracking, reading history, bookmarks, notes).
- **Unified AI Routing (BYOK):** Single `createAiRouter` orchestration layer across explanations, follow-ups, voice translation/punctuation, note organization, session recaps, Vault natural-language search, flashcards/comprehension, *What We Learned*, and OCR — with verified capability gating (`text`/`vision`/`audio`), 429 cooldown + automatic NVIDIA fallback for compatible tasks, 401/400 safety rules, bounded 1-retry for 5xx/timeout/`network_error`, and progressive streaming without duplicate requests.
- **Voice & Language:** Push-to-talk capture, editable transcripts, explicit Urdu ↔ English translation, separate punctuation cleanup, Android-compatible sentence-chunked TTS, **Save to Notes**, and **Organize with AI**.
- **Collaborative Reading Rooms:** 3-tab room layout (**Reading · Knowledge · Members**), hashed invites, Realtime presence/sync with debounce, creator-only room deletion, atomic ownership transfer, study collections, explicit **Share with Room** (private by default), duplicate `source_digest` protection, author-only unsharing, and private independent deck study.
- **Knowledge Vault & Revision:** Offline keyword + 6-facet search, grounded natural-language search (`searchKnowledge`), *What We Learned* structured entries, and calm spaced repetition (Again/Hard/Good/Easy, zero streaks/rankings).
- **OCR & Seerah/History Explorer:** Consent-gated `expo-image-picker` + Gemini Vision OCR (physical books + scanned PDF fallback) with temp-file deletion and editable text; source-grounded timeline with explicit confidence flags and separately displayed conflicting reports.
- **Phase 7 Hardening:** Top-level `AppErrorBoundary`, strictly opt-in redacted telemetry, local JSON export & clear-local-data (clearly separated from remote Supabase account deletion), and accessibility pass fixing 16 missing `accessibilityRole`/label gaps.

## Android Release Configuration Audit
| Setting | Current Value | Notes |
| :--- | :--- | :--- |
| Application ID | `com.iqra.app` | Provisional — confirm permanently before first signed release |
| URL Scheme | `iqra` | Deep links (`iqra://rooms?code=...`) |
| Version / Code | `0.1.0` / `versionCode: 1` | Increment `versionCode` on every release build |
| Runtime Policy | `{ "policy": "fingerprint" }` | Auto-hashes native surface for OTA compatibility |
| Updates Enabled | `false` (`checkAutomatically: "NEVER"`) | Intentionally disabled until update host & signing are approved |
| Build Profiles | `development`, `preview`, `production` (`apk`) | Local/direct distribution (`IQRA_DISTRIBUTION_MODE: "direct"`) |
| Permissions | `RECORD_AUDIO` (`expo-audio`), `CAMERA`/`READ_MEDIA_IMAGES` (`expo-image-picker`, `microphonePermission: false`) | Requested only on demand |

## Mandatory Release Blockers (Must Close Before Public Release)
1. **Release-build performance benchmarks (Spec §6):** Cold launch, warm launch, PDF first-page render, 60 FPS scroll, memory/battery, and AI TTFT have **not** been measured on a signed release APK on a physical mid-range Android device (Expo Go measurements are dev-mode only).
2. **Production signing keystore:** No production Android release keystore is configured or audited in this repo.
3. **Unified in-app updater (Spec §12):** Neither Expo OTA hosting/signing nor native APK in-app download/installer flow is implemented or production-tested yet.
4. **Server-side account deletion Edge Function:** Local data clearing works; remote `auth.users` deletion requires an authenticated server-side Edge Function.
5. **Physical OCR evaluation:** Fill [phase6-ocr-evaluation.md](./phase6-ocr-evaluation.md) with real English, Urdu Nastaliq, Arabic diacritic, mixed, and low-light captures.
6. **Production `npm audit` findings:** 8 transitive/direct advisories remain (`6 moderate, 2 high`: `css-select`, `css-what`, `domutils` via `react-native-svg`; `minimatch`/`@expo/fingerprint` via `expo` — no safe non-breaking fix without forcing major downgrade to `expo@52`).

## Verified Live Supabase RLS Status (`67/67 PASS`)
- `0001` (Phase 1): 12/12 PASS
- `0004` (Phase 4): 15/15 PASS
- `0005` (Phase 4 Enhancements): 11/11 PASS
- `0006` (Phase 5): 10/10 PASS
- `0007` (Phase 5.5): 13/13 PASS
- `0008` (Phase 6): 6/6 PASS
