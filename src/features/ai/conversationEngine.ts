import {
  parseAndValidateExplanation,
  parseAndValidateReadingQuestion,
} from './schemaValidator';
import type {
  AiConversationTurn,
  AiMessageRecord,
  AiStructuredAnswer,
  AnswerReadingQuestionV1,
  ConversationMode,
  ExplainSelectionV1,
} from './types';

/** Maximum verbatim recent turns sent on each follow-up to keep token usage bounded */
export const MAX_VERBATIM_TURNS = 6;
/** Maximum characters stored per message `sourceExcerpt` (never duplicates full OCR pages) */
export const MAX_SOURCE_EXCERPT_CHARS = 240;
/** Maximum characters kept inside rolling `contextSummary` */
export const MAX_CONTEXT_SUMMARY_CHARS = 1200;

/**
 * Serializes a validated `ExplainSelectionV1` payload for storage in `ai_messages.content`
 * (zero database schema migration required; legacy plain-text rows remain readable).
 */
export function serializeStructuredExplanation(data: ExplainSelectionV1): string {
  return JSON.stringify(data);
}

/**
 * Serializes a validated `AnswerReadingQuestionV1` payload for storage in `ai_messages.content`
 * tagged with `schema: 'AnswerReadingQuestionV1'` so renderers preserve the distinct contract.
 */
export function serializeReadingQuestionAnswer(data: AnswerReadingQuestionV1): string {
  return JSON.stringify({
    schema: 'AnswerReadingQuestionV1',
    ...data,
  });
}

/**
 * Attempts to parse and strictly validate either an `AnswerReadingQuestionV1` or an
 * `ExplainSelectionV1` payload from a stored or in-memory assistant message.
 * Returns `null` for legacy plain-text messages so they continue rendering cleanly.
 */
export function tryParseStructuredAnswer(rawContent: string): AiStructuredAnswer | null {
  const trimmed = rawContent.trim();
  if (!trimmed.startsWith('{')) {
    return null;
  }
  try {
    const rawObj = JSON.parse(trimmed) as Record<string, unknown>;
    if (rawObj && rawObj.schema === 'AnswerReadingQuestionV1') {
      return {
        kind: 'answer_reading_question',
        data: parseAndValidateReadingQuestion(trimmed, 'gemini').data,
      };
    }
    if (rawObj && typeof rawObj.answer === 'string' && !rawObj.meaning_in_context) {
      return {
        kind: 'answer_reading_question',
        data: parseAndValidateReadingQuestion(trimmed, 'gemini').data,
      };
    }
  } catch {
    // Fall through to ExplainSelectionV1 validation attempt
  }
  try {
    return {
      kind: 'explain_selection',
      data: parseAndValidateExplanation(trimmed, 'gemini').data,
    };
  } catch {
    return null;
  }
}

/**
 * Backward-compatible helper returning `ExplainSelectionV1` when present.
 */
export function tryParseStructuredExplanation(rawContent: string): ExplainSelectionV1 | null {
  const parsed = tryParseStructuredAnswer(rawContent);
  return parsed?.kind === 'explain_selection' ? parsed.data : null;
}

/**
 * Converts a structured Iqra answer (`ExplainSelectionV1` or `AnswerReadingQuestionV1`)
 * into concise plain text suitable for TTS speech, rolling context summaries, and prompt history.
 */
export function formatStructuredAnswerPlainText(
  data: ExplainSelectionV1 | AnswerReadingQuestionV1
): string {
  if ('answer' in data) {
    const parts: string[] = [data.answer.trim()];
    if (data.simple_explanation?.trim()) {
      parts.push(data.simple_explanation.trim());
    }
    if (data.example?.trim()) {
      parts.push(`Example: ${data.example.trim()}`);
    }
    return parts.filter(Boolean).join(' ');
  }
  const parts: string[] = [data.meaning_in_context.trim(), data.simple_explanation.trim()];
  if (data.example?.trim()) {
    parts.push(`Example: ${data.example.trim()}`);
  }
  return parts.filter(Boolean).join(' ');
}

function readableMessageText(m: Pick<AiMessageRecord, 'role' | 'content'>): string {
  if (m.role === 'assistant') {
    const structured = tryParseStructuredAnswer(m.content);
    if (structured) {
      return formatStructuredAnswerPlainText(structured.data);
    }
  }
  return m.content;
}

/**
 * Truncates OCR/page reference text to a compact excerpt so full-page OCR content
 * is never duplicated inside every message row.
 */
export function buildCompactSourceExcerpt(rawText: string | null | undefined): string | null {
  if (!rawText) return null;
  const normalized = rawText.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  return normalized.length <= MAX_SOURCE_EXCERPT_CHARS
    ? normalized
    : `${normalized.slice(0, MAX_SOURCE_EXCERPT_CHARS - 1).trimEnd()}…`;
}

/**
 * Generates a readable conversation title from actual conversation content
 * (never generic "Chat 1").
 */
export function generateConversationTitle(params: {
  bookTitle?: string | null;
  pageLabel?: string | null;
  firstPrompt?: string | null;
}): string {
  const prompt = (params.firstPrompt ?? '').replace(/\s+/g, ' ').trim();
  if (prompt) {
    const cleaned = prompt
      .replace(/^(explain|what does|can you explain|please explain)\s+/i, '')
      .trim();
    if (cleaned.length >= 6) {
      return cleaned.length <= 60 ? cleaned : `${cleaned.slice(0, 57).trimEnd()}…`;
    }
  }
  const book = (params.bookTitle ?? '').trim();
  const page = (params.pageLabel ?? '').trim();
  if (book && page) {
    return `${book} · ${page}`.slice(0, 80);
  }
  if (book) {
    return `${book} · Reading Notes`.slice(0, 80);
  }
  return page ? `Reading Chat · ${page}` : 'Reading Conversation';
}

export interface BoundedConversationContext {
  /** Compact summary of older turns pruned beyond MAX_VERBATIM_TURNS */
  contextSummary: string;
  /** Most recent turns kept verbatim for immediate continuity */
  recentTurns: AiConversationTurn[];
  prunedCount: number;
}

/**
 * Pure bounded-context engine: keeps the last `maxVerbatimTurns` verbatim and
 * folds older turns into a concise rolling summary so long OCR reading chats
 * remain fast, accurate, and affordable.
 */
export function buildBoundedConversationContext(params: {
  existingSummary?: string;
  messages: readonly Pick<AiMessageRecord, 'role' | 'content' | 'pageLabel'>[];
  maxVerbatimTurns?: number;
}): BoundedConversationContext {
  const maxTurns = Math.max(2, params.maxVerbatimTurns ?? MAX_VERBATIM_TURNS);
  const all = params.messages;
  if (all.length <= maxTurns) {
    return {
      contextSummary: (params.existingSummary ?? '').trim(),
      recentTurns: all.map((m) => {
        const text = readableMessageText(m);
        return {
          role: m.role,
          content: m.pageLabel ? `[${m.pageLabel}] ${text}` : text,
        };
      }),
      prunedCount: 0,
    };
  }

  const older = all.slice(0, all.length - maxTurns);
  const recent = all.slice(all.length - maxTurns);

  const summaryParts: string[] = [];
  if (params.existingSummary?.trim()) {
    summaryParts.push(params.existingSummary.trim());
  }
  for (const m of older) {
    const snippet = readableMessageText(m).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!snippet) continue;
    const prefix = m.pageLabel ? `[${m.pageLabel}] ` : '';
    summaryParts.push(`${m.role === 'user' ? 'Q' : 'A'}: ${prefix}${snippet}`);
  }

  const merged = summaryParts.join(' | ');
  const contextSummary =
    merged.length <= MAX_CONTEXT_SUMMARY_CHARS
      ? merged
      : merged.slice(merged.length - MAX_CONTEXT_SUMMARY_CHARS).trimStart();

  return {
    contextSummary,
    recentTurns: recent.map((m) => {
      const text = readableMessageText(m);
      return {
        role: m.role,
        content: m.pageLabel ? `[${m.pageLabel}] ${text}` : text,
      };
    }),
    prunedCount: older.length,
  };
}

/**
 * Pure policy helper enforcing privacy-by-default conversation persistence:
 * - `temporary_selection`: NEVER persists automatically.
 * - `ocr_persistent`: TEMPORARY by default until the user explicitly opts in
 *   via Save/Enable History (`historyEnabled === true`).
 */
export function shouldPersistConversationAutomatically(
  mode: ConversationMode,
  historyEnabled = false
): boolean {
  return mode === 'ocr_persistent' && historyEnabled === true;
}

export function shouldReuseConversationOnPageChange(params: {
  mode: ConversationMode;
  activeConversationBookId: string | null;
  currentBookId: string | null;
}): boolean {
  return (
    params.mode === 'ocr_persistent' &&
    Boolean(params.activeConversationBookId) &&
    params.activeConversationBookId === params.currentBookId
  );
}

/**
 * Formats a compact, unambiguous source locator string containing book,
 * edition (when present), chapter (when distinct from page), and page label
 * without duplicating full-page OCR text on every message.
 */
export function formatMessageSourceMeta(params: {
  bookTitle?: string | null;
  bookEdition?: string | null;
  chapterLabel?: string | null;
  pageLabel?: string | null;
}): string {
  const parts: string[] = [];
  const pushUnique = (val: string | null | undefined): void => {
    const clean = (val ?? '').trim();
    if (!clean) return;
    if (!parts.some((p) => p.toLowerCase() === clean.toLowerCase())) {
      parts.push(clean);
    }
  };
  pushUnique(params.bookTitle);
  pushUnique(params.bookEdition);
  pushUnique(params.chapterLabel);
  pushUnique(params.pageLabel);
  return parts.join(' · ');
}

/**
 * In-memory snapshot used by the reader screen to preserve an active
 * temporary OCR reading conversation across phone sheet close/reopen
 * or tablet tab switches — ZERO database or AsyncStorage writes.
 */
export interface ActiveSelectionSnapshot {
  selectedText: string;
  beforeText?: string;
  afterText?: string;
  chapterLabel: string;
  locatorType: 'pdf_page' | 'epub_cfi' | 'physical_page';
  locatorValue: string;
}

export interface TempReadingSessionSnapshot {
  bookId: string;
  activeConvId: string | null;
  historyEnabled: boolean;
  messages: AiMessageRecord[];
  contextSummary: string;
  activePageLabel: string | null;
  activeLocatorValue: string | null;
  activeExtractedText: string | null;
  activePassage?: ActiveSelectionSnapshot | null;
}
