import { DEFAULT_NVIDIA_MODEL, NVIDIA_API_BASE } from '../modelRegistry';
import { AiProviderError } from '../types';
import type {
  ProviderGenerateInput,
  ProviderGenerateOutput,
} from './geminiAdapter';
import {
  executeJsonRequest,
  executeXhrRequest,
  mapHttpStatusToError,
  sanitizeErrorMessage,
} from './sseTransport';

export type NvidiaReasoningEffort = 'low' | 'high' | 'max';

/**
 * Ordinary study/reading/OCR tasks use `low` reasoning effort on GLM-5.3-Flash.
 * Official NVIDIA NIM docs confirm that thinking is always enabled and `reasoning_effort`
 * defaults to `max` when omitted, which can stall mobile requests while emitting only
 * `reasoning_content`.
 */
export const DEFAULT_NVIDIA_REASONING_EFFORT: NvidiaReasoningEffort = 'low';
export const NVIDIA_FIRST_TOKEN_TIMEOUT_MS = 18_000;
export const NVIDIA_TOTAL_TIMEOUT_MS = 45_000;
/**
 * Reasoning tokens count directly toward `max_tokens` on GLM-5.3-Flash.
 * Ensuring a sensible minimum budget prevents internal reasoning from starving
 * structured JSON output and finishing with `finish_reason: "length"` + empty content.
 */
export const NVIDIA_MIN_JSON_MAX_TOKENS = 2048;
export const NVIDIA_MIN_TEXT_MAX_TOKENS = 512;
export const NVIDIA_MAX_ALLOWED_TOKENS = 4096;

export function computeNvidiaMaxTokens(
  requestedMaxTokens: number,
  expectJson: boolean
): number {
  const floor = expectJson ? NVIDIA_MIN_JSON_MAX_TOKENS : NVIDIA_MIN_TEXT_MAX_TOKENS;
  const safeRequested = Number.isFinite(requestedMaxTokens) && requestedMaxTokens > 0
    ? Math.round(requestedMaxTokens)
    : floor;
  return Math.min(NVIDIA_MAX_ALLOWED_TOKENS, Math.max(floor, safeRequested));
}

interface OpenAiCompatChunk {
  choices?: {
    finish_reason?: string | null;
    delta?: { content?: string | null; reasoning_content?: string | null };
    message?: { content?: string | null; reasoning_content?: string | null };
  }[];
  error?: { message?: string; code?: number | string; type?: string } | string;
}

interface ModelsListResponse {
  data?: { id?: string }[];
}

function classifyInlineNvidiaError(rawError: OpenAiCompatChunk['error']): AiProviderError {
  const rawMessage =
    typeof rawError === 'string'
      ? rawError
      : rawError?.message ?? 'NVIDIA streaming error.';
  const msg = sanitizeErrorMessage(rawMessage, 'NVIDIA streaming error.');
  const lower = msg.toLowerCase();
  const code = typeof rawError === 'object' && rawError !== null ? Number(rawError.code) : NaN;

  if (code === 429 || lower.includes('rate limit') || lower.includes('quota')) {
    return new AiProviderError({
      kind: 'quota_exhausted',
      provider: 'nvidia',
      statusCode: 429,
      message: msg,
    });
  }
  if (code === 401 || code === 403 || lower.includes('unauthorized') || lower.includes('invalid api key')) {
    return new AiProviderError({
      kind: 'invalid_key',
      provider: 'nvidia',
      statusCode: Number.isFinite(code) ? code : 401,
      message: msg,
    });
  }
  return new AiProviderError({
    kind: 'provider_unavailable',
    provider: 'nvidia',
    statusCode: Number.isFinite(code) ? code : null,
    message: msg,
  });
}

/**
 * NVIDIA NIM adapter using `z-ai/glm-5.3-flash` over the OpenAI-compatible
 * Chat Completions endpoint (`https://integrate.api.nvidia.com/v1/chat/completions`).
 *
 * - Supports text and native vision (`image_url` base64 data URI).
 * - Never accepts audio (audio transcription stays on Gemini).
 * - Sets `reasoning_effort: "low"` by default to avoid expensive max-reasoning stalls.
 * - Handles `delta.reasoning_content` safely as connecting/keep-alive progress without
 *   counting it as useful response tokens or disarming the first-content timeout.
 * - Immediately aborts on inline SSE error frames instead of hanging until timeout.
 */
export async function generateWithNvidia(
  input: ProviderGenerateInput,
  options?: {
    reasoningEffort?: NvidiaReasoningEffort;
    firstTokenTimeoutMs?: number;
  }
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
  const effectiveMaxTokens = computeNvidiaMaxTokens(input.maxOutputTokens, expectJson);
  const body = JSON.stringify({
    model: effectiveModel,
    messages: [
      { role: 'system', content: input.prompt.systemPrompt },
      { role: 'user', content: userContent },
    ],
    temperature: 0.2,
    max_tokens: effectiveMaxTokens,
    reasoning_effort: reasoningEffort,
    stream: useStreaming,
  });

  const totalTimeoutMs =
    Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
      ? input.timeoutMs
      : NVIDIA_TOTAL_TIMEOUT_MS;
  const requestedFirstTokenMs = options?.firstTokenTimeoutMs ?? NVIDIA_FIRST_TOKEN_TIMEOUT_MS;
  const firstTokenTimeoutMs = Math.min(requestedFirstTokenMs, totalTimeoutMs);

  let accumulatedStreamText = '';
  let lastFinishReason: string | null | undefined;
  let firstTokenRecorded = false;
  let recordedTtftMs: number | null = null;
  let sawReasoningOnly = false;
  let inlineStreamError: AiProviderError | null = null;

  let res;
  try {
    res = useStreaming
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
                const err = classifyInlineNvidiaError(chunk.error);
                inlineStreamError = err;
                // Abort SSE stream immediately instead of hanging until timeout
                return err;
              }
              const choice = chunk.choices?.[0];
              if (choice?.finish_reason) {
                lastFinishReason = choice.finish_reason;
              }
              if (choice?.delta?.reasoning_content) {
                if (!firstTokenRecorded) {
                  sawReasoningOnly = true;
                  input.onPhase?.('connecting');
                }
              }
              const delta = typeof choice?.delta?.content === 'string' ? choice.delta.content : '';
              if (delta) {
                const isUsefulFirst = !firstTokenRecorded && delta.trim().length > 0;
                if (firstTokenRecorded || isUsefulFirst) {
                  accumulatedStreamText += delta;
                }
                if (isUsefulFirst) {
                  firstTokenRecorded = true;
                  recordedTtftMs = Math.max(0, Date.now() - startMs);
                  input.onPhase?.('receiving');
                  input.onFirstToken?.(recordedTtftMs);
                  input.onStreamDelta?.(delta, accumulatedStreamText.length);
                  // Clear firstTokenTimer ONLY when actual non-whitespace answer content arrives
                  return true;
                }
                if (firstTokenRecorded) {
                  input.onStreamDelta?.(delta, accumulatedStreamText.length);
                }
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
          timeoutMs: totalTimeoutMs,
          signal: input.signal,
        });
  } catch (err: unknown) {
    if (err instanceof AiProviderError && err.kind === 'timeout' && sawReasoningOnly && !firstTokenRecorded) {
      throw new AiProviderError({
        kind: 'timeout',
        provider: 'nvidia',
        message: `NVIDIA GLM-5.3-Flash emitted only reasoning without useful answer text within ${Math.round(firstTokenTimeoutMs / 1000)}s. Tap Retry or switch to Gemini.`,
      });
    }
    throw err;
  }

  if (res.status < 200 || res.status >= 300) {
    throw mapHttpStatusToError({
      provider: 'nvidia',
      status: res.status,
      retryAfterMs: res.retryAfterMs,
      bodyText: res.rawText,
    });
  }

  if (inlineStreamError) {
    throw inlineStreamError;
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
      throw classifyInlineNvidiaError(payload.error);
    }
    const msg = payload.choices?.[0]?.message;
    lastFinishReason = payload.choices?.[0]?.finish_reason ?? lastFinishReason;
    if (msg?.reasoning_content && !msg?.content) {
      sawReasoningOnly = true;
    }
    finalText = typeof msg?.content === 'string' ? msg.content : '';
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

export type NvidiaConnectionTestResult =
  | {
      ok: true;
      latencyMs: number;
      firstContentMs: number | null;
      modelAvailable: boolean;
      inferenceVerified: boolean;
    }
  | {
      ok: false;
      error: AiProviderError;
      modelAvailable?: boolean;
      inferenceVerified?: boolean;
    };

/**
 * Verifies NVIDIA NIM key validity, confirms `z-ai/glm-5.3-flash` is listed on `/v1/models`,
 * AND runs a lightweight real streaming inference probe (`POST /v1/chat/completions`) so the
 * Settings check catches real timeouts/reasoning-only stalls rather than passing on `/models` alone.
 * Never logs or exposes the API key.
 */
export async function testNvidiaConnection(params: {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Default true: verifies real text generation, not just /v1/models listing */
  verifyInference?: boolean;
}): Promise<NvidiaConnectionTestResult> {
  const start = Date.now();
  const targetModel = params.model?.trim() || DEFAULT_NVIDIA_MODEL;
  const timeoutMs = params.timeoutMs ?? 20_000;
  try {
    const res = await executeJsonRequest('nvidia', {
      url: `${NVIDIA_API_BASE}/models`,
      method: 'GET',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        Accept: 'application/json',
      },
      timeoutMs: Math.min(timeoutMs, 15_000),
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
        modelAvailable: false,
        inferenceVerified: false,
        error: new AiProviderError({
          kind: 'provider_unavailable',
          provider: 'nvidia',
          statusCode: 404,
          message: `API key is valid, but model "${targetModel}" was not found on your NVIDIA NIM endpoint.`,
        }),
      };
    }

    if (params.verifyInference === false) {
      return {
        ok: true,
        latencyMs: Math.max(0, Date.now() - start),
        firstContentMs: null,
        modelAvailable: true,
        inferenceVerified: false,
      };
    }

    // Step 2: real lightweight inference probe (measures first useful content latency separately)
    const probeStart = Date.now();
    const probeOut = await generateWithNvidia(
      {
        apiKey: params.apiKey,
        model: targetModel,
        prompt: {
          promptVersion: 'nvidia_probe',
          systemPrompt: 'Reply with the single word OK.',
          userPrompt: 'Ping',
        },
        maxOutputTokens: NVIDIA_MIN_TEXT_MAX_TOKENS,
        timeoutMs,
        enableStreaming: true,
        expectJson: false,
        signal: params.signal,
      },
      {
        reasoningEffort: 'low',
        firstTokenTimeoutMs: Math.min(timeoutMs, NVIDIA_FIRST_TOKEN_TIMEOUT_MS),
      }
    );

    return {
      ok: true,
      latencyMs: Math.max(0, Date.now() - probeStart),
      firstContentMs: probeOut.timeToFirstTokenMs,
      modelAvailable: true,
      inferenceVerified: true,
    };
  } catch (err: unknown) {
    if (err instanceof AiProviderError) {
      return {
        ok: false,
        modelAvailable: true,
        inferenceVerified: false,
        error: err,
      };
    }
    return {
      ok: false,
      inferenceVerified: false,
      error: new AiProviderError({
        kind: 'network_error',
        provider: 'nvidia',
        message: 'Could not reach NVIDIA NIM. Check your network connection.',
      }),
    };
  }
}
