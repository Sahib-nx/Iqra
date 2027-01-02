import type { LocatorType } from '@/domain/models';

export type AiProviderId = 'gemini' | 'nvidia';

export type AiTargetLanguage = 'en' | 'ur';

export type AiDetailLevel = 'shorter' | 'simple' | 'more_detail' | 'example';

export type AiTaskType = 'explain_selection' | 'reading_followup';

export type ClaimBasis = 'provided_passage' | 'verified_reference' | 'general_context';

export type ClaimVerification =
  | 'verified'
  | 'unverified'
  | 'disputed'
  | 'not_applicable';

export interface ImportantTerm {
  term: string;
  meaning: string;
  language: string;
}

export interface SourceClaim {
  claim: string;
  basis: ClaimBasis;
  reference: string | null;
  verification: ClaimVerification;
}

/**
 * Spec §12.3 structured output contract (ExplainSelectionV1).
 * NOTE: In Phase 2, AI-generated references are NEVER marked `verified`
 * automatically — the validator enforces `unverified` (or `disputed`/`not_applicable`)
 * until backed by an actual verified reference source.
 */
export interface ExplainSelectionV1 {
  meaning_in_context: string;
  simple_explanation: string;
  example: string | null;
  important_terms: ImportantTerm[];
  source_claims: SourceClaim[];
  uncertainty_note: string | null;
  follow_up_questions: string[];
  /** True if response touched a personal/consequential religious ruling -> scholar referral required */
  scholar_referral_note: string | null;
}

export type AnswerBasis =
  | 'provided_passage'
  | 'book_context'
  | 'general_context'
  | 'mixed';

/**
 * Spec §7.5 dedicated structured output contract for general Reading Chat
 * questions & follow-up questions (`answerReadingQuestion`).
 * Distinct from `ExplainSelectionV1` — never uses empty `selected_text`
 * as a substitute for a general reading question.
 */
export interface AnswerReadingQuestionV1 {
  answer: string;
  answer_basis: AnswerBasis;
  simple_explanation: string | null;
  example: string | null;
  important_terms: ImportantTerm[];
  source_claims: SourceClaim[];
  uncertainty_note: string | null;
  suggested_followups: string[];
  scholar_referral_note: string | null;
}

export type AiStructuredAnswer =
  | { kind: 'explain_selection'; data: ExplainSelectionV1 }
  | { kind: 'answer_reading_question'; data: AnswerReadingQuestionV1 };

export interface AiQuestionContext {
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  bookEdition: string | null;
  chapterLabel: string | null;
  locatorType: LocatorType;
  locatorValue: string;
  /** Present ONLY when a passage or OCR excerpt is actively pinned */
  selectedPassage?: string | null;
  beforeText?: string;
  afterText?: string;
}

export interface AiQuestionResponseResult {
  data: AnswerReadingQuestionV1;
  provider: AiProviderId;
  model: string;
  promptVersion: string;
  usedFallback: boolean;
  fallbackReason: string | null;
  latencyMs: number;
  timeToFirstTokenMs: number | null;
}

export interface AiSourceContext {
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  bookEdition: string | null;
  chapterLabel: string | null;
  locatorType: LocatorType;
  locatorValue: string;
  selectedText: string;
  beforeText?: string;
  afterText?: string;
}

export interface AiConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export type AiErrorKind =
  | 'no_key'
  | 'invalid_key' // 401 / 403
  | 'quota_exhausted' // 429
  | 'invalid_request' // 400
  | 'server_error' // 5xx
  | 'timeout'
  | 'network_error'
  | 'cancelled'
  | 'malformed_output'
  | 'provider_unavailable';

export class AiProviderError extends Error {
  readonly kind: AiErrorKind;
  readonly provider: AiProviderId;
  readonly statusCode: number | null;
  readonly retryAfterMs: number | null;

  constructor(params: {
    kind: AiErrorKind;
    provider: AiProviderId;
    message: string;
    statusCode?: number | null;
    retryAfterMs?: number | null;
  }) {
    super(params.message);
    this.name = 'AiProviderError';
    this.kind = params.kind;
    this.provider = params.provider;
    this.statusCode = params.statusCode ?? null;
    this.retryAfterMs = params.retryAfterMs ?? null;
  }
}

export interface AiResponseResult {
  data: ExplainSelectionV1;
  provider: AiProviderId;
  model: string;
  promptVersion: string;
  fromCache: boolean;
  usedFallback: boolean;
  fallbackReason: string | null;
  latencyMs: number;
  timeToFirstTokenMs: number | null;
}

export interface AiUserSettings {
  geminiEnabled: boolean;
  nvidiaEnabled: boolean;
  /** Spec §7.2: explicit user opt-in required before falling back on Gemini 401 */
  allowFallbackOnInvalidKey: boolean;
  geminiModel: string;
  nvidiaModel: string;
  defaultLanguage: AiTargetLanguage;
}

export type ConversationMode = 'temporary_selection' | 'ocr_persistent';

export interface AiConversationRecord {
  id: string;
  ownerId: string;
  bookId: string | null;
  mode: ConversationMode;
  title: string;
  contextSummary: string;
  lastPageLabel: string | null;
  lastLocatorValue: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessageRecord {
  id: string;
  conversationId: string;
  ownerId: string;
  role: 'user' | 'assistant';
  content: string;
  provider: AiProviderId | null;
  model: string | null;
  taskType: AiTaskType;
  /** Per-message source reference — never duplicates full-page OCR text */
  pageLabel: string | null;
  locatorValue: string | null;
  sourceExcerpt: string | null;
  createdAt: string;
}

export interface SavedExplanationRecord {
  id: string;
  ownerId: string;
  bookId: string;
  bookTitle: string;
  bookEdition: string | null;
  chapterLabel: string | null;
  locatorType: LocatorType;
  locatorValue: string;
  selectedText: string;
  explanation: ExplainSelectionV1;
  language: AiTargetLanguage;
  provider: AiProviderId;
  model: string;
  visibility: 'private';
  createdAt: string;
}
