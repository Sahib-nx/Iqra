import {
  clearAiResponseCache,
  createSqliteExplanationCache,
  DEFAULT_AI_USER_SETTINGS,
  getAiUserSettings,
} from '@/data/sqlite/aiRepositories';
import { getSupabaseClient, registerAuthCacheClearHook } from '@/data/supabase/client';
import type { InlineMediaPart } from './adapters/geminiAdapter';
import type { StreamPhase } from './adapters/sseTransport';
import { DEFAULT_CACHE_OWNER_ID } from './cache';
import type { AiModality } from './modelRegistry';
import { createAiRouter, type AiTaskResult } from './router';
import type { AiProviderId, AiUserSettings } from './types';

/**
 * Resolves the active authenticated Supabase user ID for cache isolation,
 * falling back to 'local-guest' when offline/unauthenticated.
 */
export async function resolveActiveAiCacheOwnerId(): Promise<string> {
  try {
    const client = getSupabaseClient();
    if (!client) return DEFAULT_CACHE_OWNER_ID;
    const { data } = await client.auth.getSession();
    const userId = data?.session?.user?.id?.trim();
    return userId || DEFAULT_CACHE_OWNER_ID;
  } catch {
    return DEFAULT_CACHE_OWNER_ID;
  }
}

/**
 * Single shared orchestration router used across ALL Iqra AI tasks
 * (explanations, voice, notes, recaps, Vault NL search, flashcards,
 * What We Learned, reading conversations, and OCR).
 *
 * Sharing ONE instance ensures quota cooldowns (HTTP 429) learned on one
 * feature apply consistently everywhere without redundant failing calls.
 */
export const sharedAiRouter = createAiRouter({
  cache: createSqliteExplanationCache(),
  getOwnerId: resolveActiveAiCacheOwnerId,
});

// Automatically flush local AI explanation cache on any Supabase sign-out or account switch
// (including token revocation or session replacement outside UI buttons).
registerAuthCacheClearHook(clearAiResponseCache);

export async function resolveRuntimeAiSettings(
  override?: Partial<AiUserSettings>
): Promise<AiUserSettings> {
  let base: AiUserSettings;
  try {
    base = await getAiUserSettings();
  } catch {
    base = { ...DEFAULT_AI_USER_SETTINGS };
  }
  return override ? { ...base, ...override } : base;
}

export async function runRoutedAiTask(params: {
  taskName: string;
  scopeKey?: string;
  modality: AiModality;
  systemPrompt: string;
  userPrompt: string;
  inlineMedia?: InlineMediaPart;
  maxOutputTokens: number;
  timeoutMs?: number;
  expectJson?: boolean;
  preferredProvider?: AiProviderId;
  enableStreaming?: boolean;
  modelOverride?: string;
  settingsOverride?: Partial<AiUserSettings>;
  signal?: AbortSignal;
  onPhase?: (phase: StreamPhase, provider: AiProviderId) => void;
  onStreamDelta?: (deltaText: string, totalChars: number, provider: AiProviderId) => void;
}): Promise<AiTaskResult> {
  const settings = await resolveRuntimeAiSettings(params.settingsOverride);
  if (params.modelOverride) {
    settings.geminiModel = params.modelOverride;
  }

  return sharedAiRouter.executeTask({
    requestId: `${params.taskName}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    scopeKey: params.scopeKey ?? params.taskName,
    taskName: params.taskName,
    modality: params.modality,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    inlineMedia: params.inlineMedia,
    maxOutputTokens: params.maxOutputTokens,
    timeoutMs: params.timeoutMs,
    expectJson: params.expectJson,
    preferredProvider: params.preferredProvider,
    enableStreaming: params.enableStreaming,
    settings,
    signal: params.signal,
    onPhase: params.onPhase,
    onStreamDelta: params.onStreamDelta,
  });
}
