# Iqra — Privacy Policy & Data Handling Summary (Draft v0.1.0)

## 1. Local-First by Default
- Books (PDF/EPUB files), reading positions, bookmarks, highlights, personal notes, Knowledge Vault items, flashcards, and history study notes are stored **locally on your device** in SQLite and app-managed storage.
- You can read, take notes, and revise offline in **Local Guest Mode** without creating an account.

## 2. BYOK AI Provider Keys & Processing
- AI features use **Bring Your Own Key (BYOK)**: you enter your own Gemini (primary) and optional NVIDIA NIM API key.
- Keys are stored exclusively in OS secure storage (`expo-secure-store`, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`). Keys are **never** stored in AsyncStorage, SQLite, Supabase tables, analytics, crash logs, or source code.
- When you trigger an AI action (Explain, Voice Transcription/Translation, Note Organization, Recap, Vault Search, Flashcards, What We Learned, or OCR), the selected content is sent directly over HTTPS to your chosen provider under that provider's privacy and retention terms.

## 3. Voice Audio & OCR Images
- **Voice recordings** and **camera/gallery OCR images** are treated as temporary processing inputs.
- Microphone and camera permissions are requested **only** when you invoke voice or OCR.
- OCR requires an explicit consent checkbox before sending a single page image to Gemini (BYOK).
- Temporary audio and image files are deleted immediately after processing or cancellation. Raw audio and raw photos are **never** uploaded to Supabase or logged.

## 4. Shared Reading Rooms
- Private notes, private reflections, voice recordings, bookmarks, and API keys are **never** shared automatically.
- **Share with Room** publishes a separate snapshot copy only to active, non-revoked members of the room you select.
- Book files (PDF/EPUB) are **never** uploaded or redistributed through reading rooms; rooms exchange bibliographic metadata and a content fingerprint only.
- When you share a *What We Learned* recap, **Our Reflections** starts unchecked (private by default).

## 5. Crash Reporting & Opt-In Diagnostics
- Diagnostics/analytics are **OFF by default** and strictly opt-in in **Settings → Sync & Diagnostics**.
- Crash reports (`AppErrorBoundary`) capture only redacted error metadata and component area — **never** API keys, JWTs, book text, personal notes, transcripts, or audio.

## 6. Data Export & Deletion
- **Export Local Data** (in **Settings → Data & Privacy**) writes a local JSON backup excluding API keys, raw audio, raw images, and full PDF/EPUB files.
- **Clear Local Data** permanently wipes all local SQLite records and deletes SecureStore API keys **on this device only**.
- **Remote Account Deletion:** Clearing local data does **not** delete a remote Supabase account. Server-side deletion of `auth.users` requires an authenticated deletion Edge Function / administrator workflow (planned before public release).
