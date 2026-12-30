# Phase 3 — Real-Device Urdu ASR Evaluation Sheet

**Spec references:** §8.1, §8.3, §13.4  
**Initial candidate provider:** Gemini audio input (`gemini-3.5-flash-lite`, existing BYOK key)  
**Excluded as assumed Urdu provider:** NVIDIA Riva / Speech NIM pre-trained ASR (Urdu `ur-PK`/`ur-IN` not listed in official support matrix)

> **Important integrity note:** Do **not** label Gemini transcription as guaranteed verbatim. Always review the AI transcription before submitting to chat. **Roman Urdu** is an **output-script preference** for spoken Urdu, not a separate spoken language.

## Consented Device Test Corpus (Record on Physical Android Phone)

Score each clip with `computeWordErrorRate` / `scoreBenchmarkSample` in [asrBenchmark.ts](../src/features/voice/asrBenchmark.ts):

| ID | Category | Spoken Language | Output Script | Reference Phrase | Observed Transcript | WER | Terms Retained | Latency (s) | Pass / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ur-script-01` | Urdu script | `ur` | `urdu_script` | صبر اور شکر کا مطلب آسان الفاظ میں سمجھائیں | *(pending device test)* | — | — | — | Pending |
| `ur-roman-01` | Roman Urdu output | `ur` | `roman_urdu` | Sabr aur shukr ka matlab asaan alfaaz mein samjhain | *(pending device test)* | — | — | — | Pending |
| `code-switch-01` | Code-switching | `auto` | `roman_urdu` | Imam al-Nawawi is hadith mein niyyah ke baare mein kya samjha rahe hain | *(pending device test)* | — | — | — | Pending |
| `en-islamic-01` | English + noisy | `en` | `urdu_script` | Explain the context of Surah Al-Asr and why patience is paired with truth | *(pending device test)* | — | — | — | Pending |

## Decision Rule (Spec §13.4)
- Confirm Urdu script output never switches to Devanagari/Hindi.
- Confirm proper names and Islamic/Arabic terms (`sabr`, `shukr`, `niyyah`, `hadith`, `Surah Al-Asr`) are preserved accurately or flagged `[unclear]`.
- Keep Gemini as the active provider only after reviewing the recorded real-device scores above; otherwise evaluate an alternative Urdu-capable ASR provider before final Phase 3 approval.
