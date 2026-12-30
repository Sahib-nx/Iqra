import { NVIDIA_API_BASE } from '../modelRegistry';
import { AiProviderError } from '../types';
import type {
  ProviderGenerateInput,
  ProviderGenerateOutput,
} from './geminiAdapter';
import { executeJsonRequest, mapHttpStatusToError } from './sseTransport';

interface OpenAiCompatChunk {
  choices?: {
    finish_reason?: string | null;
    delta?: { content?: string };
    message?: { content?: string };
  }[];
}

/**
 * Optional NVIDIA NIM adapter (OpenAI-compatible Chat Completions endpoint).
 * Gemini alone must always work when NVIDIA is unconfigured or disabled.
 */
export async function generateWithNvidia(
  input: ProviderGenerateInput
): Promise<ProviderGenerateOutput> {
  const startMs = Date.now();
  input.onPhase?.('connecting');

  const body = JSON.stringify({
    model: input.model,
    messages: [
      { role: 'system', content: input.prompt.systemPrompt },
      { role: 'user', content: input.prompt.userPrompt },
    ],
    temperature: 0.2,
    max_tokens: input.maxOutputTokens,
    stream: false,
  });

  const res = await executeJsonRequest('nvidia', {
    url: `${NVIDIA_API_BASE}/chat/completions`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${input.apiKey}`,
      Accept: 'application/json',
    },
    body,
    timeoutMs: input.timeoutMs,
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

  input.onPhase?.('validating');

  let payload: OpenAiCompatChunk;
  try {
    payload = JSON.parse(res.rawText) as OpenAiCompatChunk;
  } catch {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: 'nvidia',
      message: 'NVIDIA returned an unreadable response. Please retry.',
    });
  }

  const lastFinishReason = payload.choices?.[0]?.finish_reason;
  const finalText = payload.choices?.[0]?.message?.content ?? '';

  if (!finalText.trim()) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: 'nvidia',
      message:
        lastFinishReason === 'length'
          ? 'NVIDIA stopped at the output limit before finishing. Tap Retry or choose Shorter.'
          : 'NVIDIA returned an empty response. Please retry.',
    });
  }

  if (lastFinishReason === 'length' && !finalText.trim().endsWith('}')) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: 'nvidia',
      message:
        'NVIDIA stopped at the output limit before completing the answer. Tap Retry or choose Shorter.',
    });
  }

  const elapsedMs = Math.max(0, Date.now() - startMs);
  input.onFirstToken?.(elapsedMs);

  return {
    rawText: finalText,
    model: input.model,
    timeToFirstTokenMs: elapsedMs,
    streamed: false,
  };
}

/**
 * Lightweight connectivity & key validity test using GET /v1/models.
 * Never logs or exposes the API key.
 */
export async function testNvidiaConnection(params: {
  apiKey: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; latencyMs: number } | { ok: false; error: AiProviderError }> {
  const start = Date.now();
  try {
    const res = await executeJsonRequest('nvidia', {
      url: `${NVIDIA_API_BASE}/models`,
      method: 'GET',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        Accept: 'application/json',
      },
      timeoutMs: params.timeoutMs ?? 12_000,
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
    return { ok: true, latencyMs: Math.max(0, Date.now() - start) };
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
