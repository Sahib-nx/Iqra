# Phase 6 — OCR Evaluation Plan & Results (`expo-image-picker` + Gemini Vision BYOK)

> **Status:** Pipeline implemented & unit-tested; **live camera/lighting benchmark requires physical Android device execution** with the user's Gemini BYOK key. Do **not** claim verified recognition accuracy for any language until physical samples are recorded below.

## 1. Provider Choice & Rationale

| Candidate | Expo Go (SDK 58) | Urdu Nastaliq | Arabic Diacritics | Local-only? | Decision |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **`expo-image-picker` + Gemini Vision (`gemini-3.5-flash-lite`)** | **Yes** (no APK rebuild needed) | Supported via multimodal vision prompt | Supported with explicit preservation prompt | No (BYOK HTTPS with **explicit consent** per image) | **Selected** |
| Google ML Kit Text Recognition v2 | No (custom Dev Build required) | **Not supported** | Limited/beta depending on script | Yes | Rejected for Urdu Nastaliq |
| On-device Tesseract | No (native build required) | Poor accuracy on diagonal Nastaliq ligatures | Fair on clean Naskh only | Yes | Rejected |

## 2. Privacy & Safety Safeguards Verified in Code
- Camera permission requested **only** when the user taps **Camera**.
- Gallery picker uses the OS system photo picker (`mediaTypes: ['images']`, `microphonePermission: false`).
- Explicit consent checkbox required **before** sending any image bytes to Gemini.
- Temporary camera/gallery image files are deleted immediately after OCR extraction or cancellation (`deleteTempOcrFile`).
- Raw images, OCR text, and API keys are **never** logged or uploaded to Supabase.
- OCR output is always labeled **"OCR may be inaccurate — review & edit"** before Explain / Save / Share.
- Prompts forbid silently correcting, translating, or fabricating missing words (`[illegible]` required).

## 3. Physical-Device Evaluation Matrix (To Be Measured on Device)

Run 1–2 consented printed page photos per category using **Physical Book → Scan Page (OCR)** and record exact latency, character/word errors, and failure modes:

| Sample Category | Expected Script | Device Result | Latency (s) | Observed Errors / Notes |
| :--- | :--- | :---: | :---: | :--- |
| 1. Clear English printed book page | `en` | `NOT YET MEASURED` | — | Confirm punctuation & paragraph breaks |
| 2. Clear Urdu Nastaliq printed page | `ur` | `NOT YET MEASURED` | — | Confirm ligatures, `ے`/`ہ`/`ن` endings, RTL order (no Roman Urdu conversion) |
| 3. Vocalized Arabic passage (with harakat) | `ar` | `NOT YET MEASURED` | — | Confirm tashkeel retention & zero missing letters |
| 4. Mixed English + Arabic/Urdu footnote | `mixed` | `NOT YET MEASURED` | — | Confirm mixed bidi preservation |
| 5. Difficult lighting / angled shadow | `any` | `NOT YET MEASURED` | — | Confirm `[illegible]` or warning emitted instead of hallucinated words |
| 6. Scanned PDF page (`OCR Page` fallback) | `pdf_page` | `NOT YET MEASURED` | — | Confirm WebView `captureCurrentPage()` JPEG hands off cleanly into OCR modal |

## 4. Known Limitations
- Because Gemini Vision runs over HTTPS with the user's BYOK key, OCR requires internet connectivity and a configured Gemini key. Offline manual note entry and voice notes continue working without network access.
- Large camera images above **6 MB** (decoded) are rejected cleanly with guidance to crop closer or lower resolution.
- Do not assume perfect accuracy on dense Nastaliq footnotes, faint ink, or skewed scans; always verify against the printed source page.
