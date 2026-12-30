import type { AiDetailLevel, AiProviderId, AiTaskType } from './types';

export interface ModelConfig {
  id: string;
  label: string;
  provider: AiProviderId;
  supportsStreaming: boolean;
  supportsJsonMode: boolean;
  defaultMaxOutputTokens: number;
}

export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
export const NVIDIA_API_BASE = 'https://integrate.api.nvidia.com/v1';

/**
 * Verified model registry (Dec 2026 official docs + live NVIDIA /v1/models check).
 * Keep model identifiers configurable here — never hardcode inside UI screens.
 */
export const MODEL_REGISTRY: readonly ModelConfig[] = [
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite (Primary · Fast)',
    provider: 'gemini',
    supportsStreaming: true,
    supportsJsonMode: true,
    defaultMaxOutputTokens: 1800,
  },
  {
    id: 'z-ai/glm-5.3-flash',
    label: 'GLM 5.3 Flash (NVIDIA NIM)',
    provider: 'nvidia',
    supportsStreaming: true,
    supportsJsonMode: false,
    defaultMaxOutputTokens: 1600,
  },
  {
    id: 'nvidia/nemotron-3.5-bolt-e4b',
    label: 'Nemotron 3.5 Bolt e4b (NVIDIA NIM)',
    provider: 'nvidia',
    supportsStreaming: true,
    supportsJsonMode: false,
    defaultMaxOutputTokens: 1200,
  },
];

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_NVIDIA_MODEL = 'z-ai/glm-5.3-flash';

export function getModelsForProvider(provider: AiProviderId): ModelConfig[] {
  return MODEL_REGISTRY.filter((m) => m.provider === provider);
}

export function getMaxOutputTokensForTask(
  task: AiTaskType,
  detail: AiDetailLevel
): number {
  // Generous budgets because Gemini 3.8 Flash counts thinking tokens inside maxOutputTokens
  if (detail === 'shorter') {
    return 1024;
  }
  if (detail === 'more_detail') {
    return 2600;
  }
  if (task === 'reading_followup') {
    return 1500;
  }
  return 1800;
}
