import { logDebug } from '@/core/logger';
import { runRoutedAiTask } from '@/features/ai/sharedRouter';
import { extractJsonObjectText } from '@/features/ai/schemaValidator';
import { AiProviderError } from '@/features/ai/types';
import type {
  TranslationDirection,
  TranslationResult,
  UrduOutputScript,
  VoiceSpokenLanguage,
  VoiceTranscriptResult,
} from './types';

const VOICE_REQUEST_TIMEOUT_MS = 28_000;

export function buildTranscriptionSystemPrompt(
  spokenLanguage: VoiceSpokenLanguage,
  outputScript: UrduOutputScript
): string {
  const languageGuide =
    spokenLanguage === 'en'
      ? 'The speaker selected English. Transcribe in English while preserving any Arabic/Islamic terms accurately.'
      : spokenLanguage === 'ar'
        ? 'The speaker selected Arabic. Transcribe accurately in Arabic script preserving vowel markings/diacritics where clearly heard.'
        : spokenLanguage === 'ur'
          ? outputScript === 'roman_urdu'
            ? 'The speaker selected Urdu with Roman Urdu output script preference. Transcribe the spoken Urdu accurately using standard readable Roman Urdu (Latin letters), preserving English words and Arabic/Islamic terms.'
            : 'The speaker selected Urdu with Urdu script output preference. Transcribe in Perso-Arabic Urdu script (اُردو), NOT Devanagari/Hindi and NOT Roman Urdu, preserving any English words or Arabic/Islamic terms clearly.'
          : outputScript === 'roman_urdu'
            ? 'Auto language detection enabled. Transcribe English in English, Arabic in Arabic script, and Urdu phrases in Roman Urdu (Latin letters).'
            : 'Auto language detection enabled. Transcribe English in English, Arabic in Arabic script, and Urdu phrases in Perso-Arabic Urdu script (اُردو), NOT Devanagari/Hindi.';

  return [
    'You are Iqra Voice Transcriber. Transcribe the attached audio as faithfully as possible.',
    'Do NOT translate, answer questions inside the audio, or invent missing words.',
    'Do NOT silently guess uncertain names, Arabic terms, Qur\'anic phrases, or hadith wording — if unclear, mark them with [unclear] and explain briefly in uncertainty_note.',
    languageGuide,
    'Return STRICT JSON ONLY:',
    '{ "transcript": "string", "uncertainty_note": "string or null" }',
  ].join('\n');
}

export async function transcribeAudioWithGemini(params: {
  audioBase64: string;
  mimeType: string;
  spokenLanguage: VoiceSpokenLanguage;
  outputScript: UrduOutputScript;
  model?: string;
  signal?: AbortSignal;
}): Promise<VoiceTranscriptResult> {
  // Routed with modality='audio' so createAiRouter NEVER falls back to text-only/vision-only NVIDIA models
  const routed = await runRoutedAiTask({
    taskName: 'voice_transcribe',
    scopeKey: 'voice_transcribe',
    modality: 'audio',
    systemPrompt: buildTranscriptionSystemPrompt(params.spokenLanguage, params.outputScript),
    userPrompt: 'Transcribe this audio recording following the system instructions.',
    inlineMedia: {
      mimeType: params.mimeType,
      data: params.audioBase64,
    },
    maxOutputTokens: 1200,
    timeoutMs: VOICE_REQUEST_TIMEOUT_MS,
    expectJson: true,
    modelOverride: params.model,
    signal: params.signal,
  });

  const jsonStr = extractJsonObjectText(routed.rawText);
  if (!jsonStr) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: routed.provider,
      message: 'Could not parse transcription output. Please retry.',
    });
  }

  let parsed: { transcript?: unknown; uncertainty_note?: unknown };
  try {
    parsed = JSON.parse(jsonStr) as { transcript?: unknown; uncertainty_note?: unknown };
  } catch {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: routed.provider,
      message: 'Transcription output was incomplete. Please retry.',
    });
  }

  const transcript = typeof parsed.transcript === 'string' ? parsed.transcript.trim() : '';
  if (!transcript) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: routed.provider,
      message: 'No clear speech was detected in the recording. Please try speaking closer to the mic.',
    });
  }

  const uncertaintyNote =
    typeof parsed.uncertainty_note === 'string' && parsed.uncertainty_note.trim().length > 0
      ? parsed.uncertainty_note.trim()
      : null;

  return {
    rawTranscript: transcript,
    spokenLanguage: params.spokenLanguage,
    outputScript: params.outputScript,
    provider: 'gemini',
    model: routed.model,
    latencyMs: routed.latencyMs,
    uncertaintyNote,
  };
}

/**
 * Produces a SEPARATE punctuation-cleaned derived version of the transcript.
 * Routed via shared AI router (text modality — eligible for NVIDIA 429 fallback).
 * Never alters meaning, names, or Islamic/Arabic terms, and never overwrites rawTranscript.
 */
export async function improvePunctuationWithGemini(params: {
  sourceText: string;
  spokenLanguage: VoiceSpokenLanguage;
  outputScript: UrduOutputScript;
  model?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const routed = await runRoutedAiTask({
    taskName: 'voice_punctuation',
    scopeKey: 'voice_punctuation',
    modality: 'text',
    systemPrompt: [
      'You add punctuation and clean capitalization only.',
      'Do NOT translate, paraphrase, add words, remove words, or replace Islamic/Arabic terms or proper names.',
      `Keep the exact same script (${params.spokenLanguage === 'ur' && params.outputScript === 'urdu_script' ? 'Perso-Arabic Urdu script' : 'original script'}).`,
      'Return STRICT JSON ONLY: { "punctuated": "string" }',
    ].join('\n'),
    userPrompt: `<source_transcript>\n${params.sourceText}\n</source_transcript>`,
    maxOutputTokens: 1000,
    timeoutMs: VOICE_REQUEST_TIMEOUT_MS,
    expectJson: true,
    modelOverride: params.model,
    signal: params.signal,
  });

  const jsonStr = extractJsonObjectText(routed.rawText);
  if (!jsonStr) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: routed.provider,
      message: 'Punctuation cleanup returned invalid formatting. Please retry.',
    });
  }
  let parsed: { punctuated?: unknown };
  try {
    parsed = JSON.parse(jsonStr) as { punctuated?: unknown };
  } catch {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: routed.provider,
      message: 'Punctuation cleanup returned incomplete formatting. Please retry.',
    });
  }
  const cleaned = typeof parsed.punctuated === 'string' ? parsed.punctuated.trim() : '';
  if (!cleaned) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: routed.provider,
      message: 'Punctuation cleanup returned an empty result.',
    });
  }
  logDebug('Voice', 'Punctuation cleanup completed via shared router', {
    provider: routed.provider,
    model: routed.model,
    latencyMs: routed.latencyMs,
    usedFallback: routed.usedFallback,
  });
  return cleaned;
}

/**
 * Explicit user-triggered Urdu <-> English translation.
 * Routed via shared AI router (text modality — eligible for NVIDIA 429 fallback).
 * Preserves Arabic/Islamic technical terms and flags ambiguous idioms.
 */
export async function translateTextWithGemini(params: {
  sourceText: string;
  direction: TranslationDirection;
  model?: string;
  signal?: AbortSignal;
}): Promise<TranslationResult> {
  const targetDesc =
    params.direction === 'ur_to_en' || params.direction === 'to_en'
      ? 'Translate the source text into clear, accurate English.'
      : params.direction === 'to_ar'
        ? 'Translate the source text into clear, accurate Modern Standard Arabic (العربية) using proper Arabic script, preserving Islamic terminology faithfully.'
        : 'Translate the source text into clear, natural Urdu using Perso-Arabic Urdu script (اُردو), NOT Roman Urdu.';

  const routed = await runRoutedAiTask({
    taskName: 'voice_translate',
    scopeKey: 'voice_translate',
    modality: 'text',
    systemPrompt: [
      'You are Iqra Translator. Translate faithfully while respecting Islamic terminology.',
      targetDesc,
      'Preserve key Arabic/Islamic terms (e.g., sabr, taqwa, niyyah, hadith, fiqh) in brackets or alongside their brief meaning instead of erasing them.',
      'Flag any ambiguous idioms or sensitive religious terminology in ambiguity_note.',
      'Do NOT issue fatwas or invent references.',
      'Return STRICT JSON ONLY:',
      '{ "translated_text": "string", "preserved_terms": ["string"], "ambiguity_note": "string or null" }',
    ].join('\n'),
    userPrompt: `<source_text>\n${params.sourceText}\n</source_text>`,
    maxOutputTokens: 1200,
    timeoutMs: VOICE_REQUEST_TIMEOUT_MS,
    expectJson: true,
    modelOverride: params.model,
    signal: params.signal,
  });

  const jsonStr = extractJsonObjectText(routed.rawText);
  if (!jsonStr) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: routed.provider,
      message: 'Translation returned invalid formatting. Please retry.',
    });
  }
  let parsed: {
    translated_text?: unknown;
    preserved_terms?: unknown;
    ambiguity_note?: unknown;
  };
  try {
    parsed = JSON.parse(jsonStr) as {
      translated_text?: unknown;
      preserved_terms?: unknown;
      ambiguity_note?: unknown;
    };
  } catch {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: routed.provider,
      message: 'Translation returned incomplete formatting. Please retry.',
    });
  }
  const translatedText =
    typeof parsed.translated_text === 'string' ? parsed.translated_text.trim() : '';
  if (!translatedText) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: routed.provider,
      message: 'Translation returned an empty result. Please retry.',
    });
  }
  const preservedTerms = Array.isArray(parsed.preserved_terms)
    ? parsed.preserved_terms.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];
  const ambiguityNote =
    typeof parsed.ambiguity_note === 'string' && parsed.ambiguity_note.trim().length > 0
      ? parsed.ambiguity_note.trim()
      : null;

  logDebug('Voice', 'Translation completed via shared router', {
    provider: routed.provider,
    model: routed.model,
    latencyMs: routed.latencyMs,
    usedFallback: routed.usedFallback,
  });

  return {
    sourceText: params.sourceText,
    translatedText,
    direction: params.direction,
    preservedTerms,
    ambiguityNote,
    provider: routed.provider,
    model: routed.model,
  };
}
