import type { AiConversationTurn, AiMessageRecord, ConversationMode } from './types';

/** Maximum verbatim recent turns sent on each follow-up to keep token usage bounded */
export const MAX_VERBATIM_TURNS = 6;
/** Maximum characters stored per message `sourceExcerpt` (never duplicates full OCR pages) */
export const MAX_SOURCE_EXCERPT_CHARS = 240;
/** Maximum characters kept inside rolling `contextSummary` */
export const MAX_CONTEXT_SUMMARY_CHARS = 1200;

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
      recentTurns: all.map((m) => ({
        role: m.role,
        content: m.pageLabel ? `[${m.pageLabel}] ${m.content}` : m.content,
      })),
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
    const snippet = m.content.replace(/\s+/g, ' ').trim().slice(0, 120);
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
    recentTurns: recent.map((m) => ({
      role: m.role,
      content: m.pageLabel ? `[${m.pageLabel}] ${m.content}` : m.content,
    })),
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
export interface TempReadingSessionSnapshot {
  bookId: string;
  activeConvId: string | null;
  historyEnabled: boolean;
  messages: AiMessageRecord[];
  contextSummary: string;
  activePageLabel: string | null;
  activeLocatorValue: string | null;
  activeExtractedText: string | null;
}
