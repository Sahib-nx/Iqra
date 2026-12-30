import {
  DEFAULT_AI_USER_SETTINGS,
  getAiUserSettings,
} from '@/data/sqlite/aiRepositories';
import type { InlineMediaPart } from './adapters/geminiAdapter';
import type { StreamPhase } from './adapters/sseTransport';
import type { AiModality } from './modelRegistry';
import { createAiRouter, type AiTaskResult } from './router';
import type { AiProviderId, AiUserSettings } from './types';

/**
 * Single shared orchestration router used across ALL Iqra AI tasks
 * (explanations, voice, notes, recaps, Vault NL search, flashcards,
 * What We Learned, and OCR).
 */
export const sharedAiRouter = createAiRouter();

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
  modality: AiModality;
  systemPrompt: string;
  userPrompt: string;
  inlineMedia?: InlineMediaPart;
  maxOutputTokens: number;
  timeoutMs?: number;
  modelOverride?: string;
  settingsOverride?: Partial<AiUserSettings>;
  signal?: AbortSignal;
  onPhase?: (phase: StreamPhase, provider: AiProviderId) => void;
}): Promise<AiTaskResult> {
  const settings = await resolveRuntimeAiSettings(params.settingsOverride);
  if (params.modelOverride) {
    settings.geminiModel = params.modelOverride;
  }

  return sharedAiRouter.executeTask({
    requestId: `${params.taskName}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
    taskName: params.taskName,
    modality: params.modality,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    inlineMedia: params.inlineMedia,
    maxOutputTokens: params.maxOutputTokens,
    timeoutMs: params.timeoutMs,
    settings,
    signal: params.signal,
    onPhase: params.onPhase,
  });
}
