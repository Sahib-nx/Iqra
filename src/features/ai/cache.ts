import { PROMPT_VERSION } from './promptBuilder';
import { isCompleteCacheableExplanation } from './schemaValidator';
import type {
  AiDetailLevel,
  AiProviderId,
  AiSourceContext,
  AiTargetLanguage,
  ExplainSelectionV1,
} from './types';

export const DEFAULT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Fast, deterministic non-cryptographic 64-bit hex hash (dual FNV-1a) suitable
 * for synchronous local cache keys on both Hermes and Node/Jest.
 * Never used for passwords or security tokens.
 */
function hashStringDeterministic(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function buildExplanationCacheKey(params: {
  context: AiSourceContext;
  language: AiTargetLanguage;
  detail: AiDetailLevel;
  model: string;
  promptVersion?: string;
}): string {
  const normalizedSelection = params.context.selectedText.replace(/\s+/g, ' ').trim();
  const payload = [
    params.promptVersion ?? PROMPT_VERSION,
    params.model,
    params.language,
    params.detail,
    params.context.bookId,
    params.context.bookEdition ?? '',
    params.context.locatorType,
    params.context.locatorValue,
    normalizedSelection,
  ].join('|');

  return `exp_${hashStringDeterministic(payload)}_${normalizedSelection.length}`;
}

export interface CacheEntry {
  cacheKey: string;
  provider: AiProviderId;
  model: string;
  promptVersion: string;
  language: AiTargetLanguage;
  detail: AiDetailLevel;
  explanation: ExplainSelectionV1;
  createdAt: string;
  expiresAt: string;
}

export interface ExplanationCacheStore {
  get(cacheKey: string): Promise<CacheEntry | null>;
  set(entry: CacheEntry): Promise<void>;
  clear(): Promise<void>;
}

export function isCacheEntryFresh(entry: CacheEntry, nowMs: number = Date.now()): boolean {
  const expiresMs = Date.parse(entry.expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return false;
  }
  return expiresMs > nowMs;
}

export function canCacheExplanation(data: ExplainSelectionV1 | null | undefined): boolean {
  return isCompleteCacheableExplanation(data);
}
