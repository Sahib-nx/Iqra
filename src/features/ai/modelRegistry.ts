import type { AiDetailLevel, AiProviderId, AiTaskType } from './types';

export type AiModality = 'text' | 'vision' | 'audio';
export type AiLanguageCode = 'en' | 'ur' | 'ar' | 'mixed';

export interface ModelCapabilities {
  text: boolean;
  vision: boolean;
  audio: boolean;
  supportedLanguages: readonly AiLanguageCode[];
  /** Explicit flag preventing silent routing of Urdu speech to unverified ASR models */
  verifiedForUrduAudio: boolean;
}

export interface ModelConfig {
  id: string;
  label: string;
  provider: AiProviderId;
  supportsStreaming: boolean;
  supportsJsonMode: boolean;
  defaultMaxOutputTokens: number;
  capabilities: ModelCapabilities;
}

export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
export const NVIDIA_API_BASE = 'https://integrate.api.nvidia.com/v1';

/**
 * Verified model registry (Dec 2026 official docs + live NVIDIA /v1/models check).
 * Keep model identifiers and modality capabilities here — never hardcode inside UI screens.
 */
export const MODEL_REGISTRY: readonly ModelConfig[] = [
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite (Primary · Fast)',
    provider: 'gemini',
    supportsStreaming: true,
    supportsJsonMode: true,
    defaultMaxOutputTokens: 1800,
    capabilities: {
      text: true,
      vision: true,
      audio: true,
      supportedLanguages: ['en', 'ur', 'ar', 'mixed'],
      verifiedForUrduAudio: true,
    },
  },
  {
    id: 'z-ai/glm-5.3-flash',
    label: 'GLM 5.3 Flash (NVIDIA NIM)',
    provider: 'nvidia',
    supportsStreaming: true,
    supportsJsonMode: false,
    defaultMaxOutputTokens: 1600,
    capabilities: {
      text: true,
      // Official NVIDIA NIM docs confirm native image input; does NOT support audio.
      vision: true,
      audio: false,
      supportedLanguages: ['en', 'ur', 'ar', 'mixed'],
      verifiedForUrduAudio: false,
    },
  },
  {
    id: 'nvidia/nemotron-3.5-bolt-e4b',
    label: 'Nemotron 3.5 Bolt e4b (NVIDIA NIM)',
    provider: 'nvidia',
    supportsStreaming: true,
    supportsJsonMode: false,
    defaultMaxOutputTokens: 1200,
    capabilities: {
      // Official NVIDIA docs: post-trained as a text-focused conversational agent (no audio/OCR guarantee).
      text: true,
      vision: false,
      audio: false,
      supportedLanguages: ['en', 'ur', 'ar', 'mixed'],
      verifiedForUrduAudio: false,
    },
  },
];

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_NVIDIA_MODEL = 'z-ai/glm-5.3-flash';

export function getModelsForProvider(provider: AiProviderId): ModelConfig[] {
  return MODEL_REGISTRY.filter((m) => m.provider === provider);
}

export function getModelConfig(modelId: string, provider?: AiProviderId): ModelConfig | undefined {
  return MODEL_REGISTRY.find(
    (m) => m.id === modelId && (provider ? m.provider === provider : true)
  );
}

/**
 * Verifies that a model explicitly supports the requested modality before routing
 * or falling back. Unknown models default to FALSE for non-text modalities so
 * audio/vision requests never route silently to text-only models.
 */
export function modelSupportsModality(
  modelId: string,
  modality: AiModality,
  provider?: AiProviderId
): boolean {
  const cfg = getModelConfig(modelId, provider);
  if (!cfg) {
    return modality === 'text';
  }
  return cfg.capabilities[modality];
}

export function getMaxOutputTokensForTask(
  task: AiTaskType,
  detail: AiDetailLevel
): number {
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
