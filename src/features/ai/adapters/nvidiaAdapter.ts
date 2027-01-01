import { DEFAULT_NVIDIA_MODEL, NVIDIA_API_BASE } from '../modelRegistry';
import { AiProviderError } from '../types';
import type {
  ProviderGenerateInput,
  ProviderGenerateOutput,
} from './geminiAdapter';
import { executeJsonRequest, executeXhrRequest, mapHttpStatusToError } from './sseTransport';

export type NvidiaReasoningEffort = 'low' | 'high' | 'max';

/**
 * Ordinary study/reading/OCR tasks use `low` reasoning effort on GLM-5.3-Flash.
 * Official NVIDIA NIM docs note that the model defaults to `max`, which can stall
 * mobile requests for 1-2 minutes while emitting only `reasoning_content`.
 */
export const DEFAULT_NVIDIA_REASONING_EFFORT: NvidiaReasoningEffort = 'low';
export const NVIDIA_FIRST_TOKEN_TIMEOUT_MS = 20_000;
export const NVIDIA_TOTAL_TIMEOUT_MS = 45_000;

interface OpenAiCompatChunk {
  choices?: {
    finish_reason?: string | null;
    delta?: { content?: string; reasoning_content?: string };
    message?: { content?: string; reasoning_content?: string };
  }[];
  error?: { message?: string } | string;
}

interface ModelsListResponse {
  data?: { id?: string }[];
}

/**
 * NVIDIA NIM adapter using `z-ai/glm-5.3-flash` over the OpenAI-compatible
 * Chat Completions endpoint (`https://integrate.api.nvidia.com/v1/chat/completions`).
 *
 * - Supports text and native vision (`image_url` base64 data URI).
 * - Never accepts audio (audio transcription stays on Gemini).
 * - Sets `reasoning_effort: "low"` by default to avoid expensive max-reasoning stalls.
 * - Handles `delta.reasoning_content` safely as connecting/keep-alive progress without
 *   exposing raw internal reasoning text as the final answer.
 */
export async function generateWithNvidia(
  input: ProviderGenerateInput,
  options?: { reasoningEffort?: NvidiaReasoningEffort }
): Promise<ProviderGenerateOutput> {
  const startMs = Date.now();
  const effectiveModel = input.model?.trim() || DEFAULT_NVIDIA_MODEL;
  const reasoningEffort = options?.reasoningEffort ?? DEFAULT_NVIDIA_REASONING_EFFORT;
  input.onPhase?.('connecting');

  // Guard: never send audio to NVIDIA NIM GLM
  if (input.inlineMedia && input.inlineMedia.mimeType.toLowerCase().startsWith('audio/')) {
    throw new AiProviderError({
      kind: 'invalid_request',
      provider: 'nvidia',
      message: 'NVIDIA GLM-5.3-Flash does not support audio transcription. Use Gemini for voice.',
    });
  }

  const userContent: string | Record<string, unknown>[] = input.inlineMedia
    ? [
        { type: 'text', text: input.prompt.userPrompt },
        {
          type: 'image_url',
          image_url: {
            url: `data:${input.inlineMedia.mimeType};base64,${input.inlineMedia.data}`,
          },
        },
      ]
    : input.prompt.userPrompt;

  const expectJson = input.expectJson !== false;
  // Enable progressive streaming by default for text; vision/OCR uses JSON for deterministic parsing.
  const useStreaming = Boolean(input.enableStreaming && !input.inlineMedia);
  const body = JSON.stringify({
    model: effectiveModel,
    messages: [
      { role: 'system', content: input.prompt.systemPrompt },
      { role: 'user', content: userContent },
    ],
    temperature: 0.2,
    max_tokens: input.maxOutputTokens,
    reasoning_effort: reasoningEffort,
    stream: useStreaming,
  });

  const totalTimeoutMs = Math.max(input.timeoutMs, NVIDIA_TOTAL_TIMEOUT_MS);
  const firstTokenTimeoutMs = Math.min(NVIDIA_FIRST_TOKEN_TIMEOUT_MS, totalTimeoutMs);

  let accumulatedStreamText = '';
  let lastFinishReason: string | null | undefined;
  let firstTokenRecorded = false;
  let recordedTtftMs: number | null = null;
  let sawReasoningOnly = false;
  let inlineStreamError: string | null = null;

  const res = useStreaming
    ? await executeXhrRequest('nvidia', {
        url: `${NVIDIA_API_BASE}/chat/completions`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${input.apiKey}`,
          Accept: 'text/event-stream, application/json',
        },
        body,
        timeoutMs: totalTimeoutMs,
        firstTokenTimeoutMs,
        signal: input.signal,
        onSseDataLine: (line) => {
          try {
            const chunk = JSON.parse(line) as OpenAiCompatChunk;
            if (chunk.error) {
              inlineStreamError =
                typeof chunk.error === 'string'
                  ? chunk.error
                  : chunk.error.message ?? 'NVIDIA streaming error.';
              return false;
            }
            const choice = chunk.choices?.[0];
            if (choice?.finish_reason) {
              lastFinishReason = choice.finish_reason;
            }
            if (choice?.delta?.reasoning_content) {
              sawReasoningOnly = true;
              if (!firstTokenRecorded) {
                input.onPhase?.('connecting');
              }
            }
            const delta = choice?.delta?.content ?? '';
            if (delta) {
              accumulatedStreamText += delta;
              if (!firstTokenRecorded) {
                firstTokenRecorded = true;
                recordedTtftMs = Math.max(0, Date.now() - startMs);
                input.onPhase?.('receiving');
                input.onFirstToken?.(recordedTtftMs);
              }
              input.onStreamDelta?.(delta, accumulatedStreamText.length);
              // Clear firstTokenTimer ONLY when actual answer content arrives
              return true;
            }
            return false;
          } catch {
            // Ignore partial SSE chunk boundaries
            return false;
          }
        },
      })
    : await executeJsonRequest('nvidia', {
        url: `${NVIDIA_API_BASE}/chat/completions`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${input.apiKey}`,
          Accept: 'application/json',
        },
        body,
        timeoutMs: input.inlineMedia ? Math.max(input.timeoutMs, 35_000) : totalTimeoutMs,
        signal: input.signal,
      });

  if (res.status < 200 || res.status >= 300) {
    throw mapHttpStatusToError({
      provider: 'nvidia',
      status: res.status,
      retryAfterMs: res.retryAfterMs,
      bodyText: res.rawText,
    });
  }

  if (inlineStreamError) {
    throw new AiProviderError({
      kind: 'provider_unavailable',
      provider: 'nvidia',
      message: inlineStreamError,
    });
  }

  input.onPhase?.('validating');

  let finalText = accumulatedStreamText;
  // Never attempt JSON.parse() on raw SSE (`text/event-stream`) text when a stream
  // finished with only reasoning_content or empty content.
  if (!res.streamed) {
    let payload: OpenAiCompatChunk;
    try {
      payload = JSON.parse(res.rawText) as OpenAiCompatChunk;
    } catch {
      throw new AiProviderError({
        kind: 'malformed_output',
        provider: 'nvidia',
        message: 'NVIDIA NIM returned an unreadable response. Please retry.',
      });
    }
    if (payload.error) {
      throw new AiProviderError({
        kind: 'provider_unavailable',
        provider: 'nvidia',
        message:
          typeof payload.error === 'string'
            ? payload.error
            : payload.error.message ?? 'NVIDIA NIM returned an error.',
      });
    }
    const msg = payload.choices?.[0]?.message;
    lastFinishReason = payload.choices?.[0]?.finish_reason ?? lastFinishReason;
    if (msg?.reasoning_content && !msg?.content) {
      sawReasoningOnly = true;
    }
    finalText = msg?.content ?? '';
  }

  if (!finalText.trim()) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: 'nvidia',
      message: sawReasoningOnly || lastFinishReason === 'length'
        ? 'NVIDIA GLM-5.3-Flash spent its token budget reasoning before finishing the answer. Tap Retry or choose Shorter.'
        : 'NVIDIA NIM returned an empty response. Please retry.',
    });
  }

  if (
    lastFinishReason === 'length' &&
    (!expectJson || !finalText.trim().endsWith('}'))
  ) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: 'nvidia',
      message:
        'NVIDIA GLM-5.3-Flash stopped at the output limit before completing the answer. Tap Retry or choose Shorter.',
    });
  }

  const elapsedMs = Math.max(0, Date.now() - startMs);
  if (!firstTokenRecorded) {
    recordedTtftMs = elapsedMs;
    input.onFirstToken?.(elapsedMs);
  }

  return {
    rawText: finalText,
    model: effectiveModel,
    timeToFirstTokenMs: recordedTtftMs ?? elapsedMs,
    streamed: res.streamed && accumulatedStreamText.length > 0,
  };
}

/**
 * Verifies NVIDIA NIM key validity AND checks whether `z-ai/glm-5.3-flash` is available
 * on the endpoint without misreporting model/quota/network failures as invalid credentials.
 * Never logs or exposes the API key.
 */
export async function testNvidiaConnection(params: {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; latencyMs: number; modelAvailable: boolean } | { ok: false; error: AiProviderError }> {
  const start = Date.now();
  const targetModel = params.model?.trim() || DEFAULT_NVIDIA_MODEL;
  try {
    const res = await executeJsonRequest('nvidia', {
      url: `${NVIDIA_API_BASE}/models`,
      method: 'GET',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        Accept: 'application/json',
      },
      timeoutMs: params.timeoutMs ?? 15_000,
      signal: params.signal,
    });
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        error: mapHttpStatusToError({
          provider: 'nvidia',
          status: res.status,
          retryAfterMs: res.retryAfterMs,
          bodyText: res.rawText,
        }),
      };
    }

    let modelAvailable = true;
    try {
      const parsed = JSON.parse(res.rawText) as ModelsListResponse;
      if (Array.isArray(parsed.data) && parsed.data.length > 0) {
        modelAvailable = parsed.data.some((m) => m.id === targetModel);
      }
    } catch {
      // Keep auth verified even if /models payload shape varies
    }

    if (!modelAvailable) {
      return {
        ok: false,
        error: new AiProviderError({
          kind: 'provider_unavailable',
          provider: 'nvidia',
          statusCode: 404,
          message: `API key is valid, but model "${targetModel}" was not found on your NVIDIA NIM endpoint.`,
        }),
      };
    }

    return { ok: true, latencyMs: Math.max(0, Date.now() - start), modelAvailable: true };
  } catch (err: unknown) {
    if (err instanceof AiProviderError) {
      return { ok: false, error: err };
    }
    return {
      ok: false,
      error: new AiProviderError({
        kind: 'network_error',
        provider: 'nvidia',
        message: 'Could not reach NVIDIA NIM. Check your network connection.',
      }),
    };
  }
}
