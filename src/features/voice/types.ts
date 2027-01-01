import type { LocatorType } from '@/domain/models';

export type VoiceSpokenLanguage = 'ur' | 'en' | 'ar' | 'auto';

/**
 * Roman Urdu is an output-script preference — NOT a separate spoken language.
 */
export type UrduOutputScript = 'urdu_script' | 'roman_urdu';

export type TranslationDirection = 'ur_to_en' | 'en_to_ur' | 'to_en' | 'to_ur' | 'to_ar';

export interface VoiceTranscriptResult {
  /** Immutable original ASR output returned by the model. */
  rawTranscript: string;
  spokenLanguage: VoiceSpokenLanguage;
  outputScript: UrduOutputScript;
  provider: 'gemini';
  model: string;
  latencyMs: number;
  /** Optional provider note if audio was noisy, code-switched, or partially unclear. */
  uncertaintyNote: string | null;
}

export interface TranslationResult {
  sourceText: string;
  translatedText: string;
  direction: TranslationDirection;
  preservedTerms: string[];
  ambiguityNote: string | null;
  provider: 'gemini' | 'nvidia';
  model: string;
}

export interface VoiceTranscriptRecord {
  id: string;
  ownerId: string;
  bookId: string | null;
  locatorType: LocatorType | null;
  locatorValue: string | null;
  spokenLanguage: VoiceSpokenLanguage;
  outputScript: UrduOutputScript;
  rawTranscript: string;
  editedTranscript: string | null;
  punctuatedTranscript: string | null;
  translatedText: string | null;
  translationDirection: TranslationDirection | null;
  asrProvider: 'gemini';
  asrModel: string;
  createdAt: string;
  updatedAt: string;
}

export type TtsPlaybackStatus = 'idle' | 'playing' | 'paused' | 'stopped' | 'completed';

export interface VoiceAvailabilitySummary {
  totalVoices: number;
  hasUrduVoice: boolean;
  hasEnglishVoice: boolean;
  hasArabicVoice: boolean;
  urduVoiceId: string | null;
  englishVoiceId: string | null;
  arabicVoiceId: string | null;
}

export interface AsrBenchmarkSample {
  id: string;
  category: 'urdu_script' | 'roman_urdu_output' | 'code_switching' | 'noisy_environment';
  referenceText: string;
  expectedTerms: string[];
  spokenLanguage: VoiceSpokenLanguage;
  outputScript: UrduOutputScript;
}

export interface AsrBenchmarkScore {
  sampleId: string;
  wer: number;
  termRecall: number;
  missingTerms: string[];
  latencyMs: number;
}
