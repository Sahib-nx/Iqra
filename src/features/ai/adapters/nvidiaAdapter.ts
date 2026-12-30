import { NVIDIA_API_BASE } from '../modelRegistry';
import { AiProviderError } from '../types';
import type {
  ProviderGenerateInput,
  ProviderGenerateOutput,
} from './geminiAdapter';
import { executeJsonRequest, executeXhrRequest, mapHttpStatusToError } from './sseTransport';

interface OpenAiCompatChunk {
  choices?: {
    finish_reason?: string | null;
    delta?: { content?: string };
    message?: { content?: string };
  }[];
}

/**
 * Optional NVIDIA NIM adapter (OpenAI-compatible Chat Completions endpoint).
 * Supports text and vision (OpenAI-compat image_url data URI) for multimodal models.
 * Audio is never sent here (verified NIM matrix lacks Urdu ASR).
 */
export async function generateWithNvidia(
  input: ProviderGenerateInput
): Promise<ProviderGenerateOutput> {
  const startMs = Date.now();
  input.onPhase?.('connecting');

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

  const useStreaming = Boolean(input.enableStreaming && !input.inlineMedia);
  const body = JSON.stringify({
    model: input.model,
    messages: [
      { role: 'system', content: input.prompt.systemPrompt },
      { role: 'user', content: userContent },
    ],
    temperature: 0.2,
    max_tokens: input.maxOutputTokens,
    stream: useStreaming,
  });

  let accumulatedStreamText = '';
  let lastFinishReason: string | null | undefined;
  let firstTokenRecorded = false;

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
        timeoutMs: input.timeoutMs,
        signal: input.signal,
        onSseDataLine: (line) => {
          try {
            const chunk = JSON.parse(line) as OpenAiCompatChunk;
            const delta = chunk.choices?.[0]?.delta?.content ?? '';
            if (chunk.choices?.[0]?.finish_reason) {
              lastFinishReason = chunk.choices[0].finish_reason;
            }
            if (delta) {
              accumulatedStreamText += delta;
              if (!firstTokenRecorded) {
                firstTokenRecorded = true;
                input.onPhase?.('receiving');
                input.onFirstToken?.(Math.max(0, Date.now() - startMs));
              }
              input.onStreamDelta?.(delta, accumulatedStreamText.length);
            }
          } catch {
            // Ignore partial SSE chunk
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

  let finalText = accumulatedStreamText;
  if (!res.streamed || !finalText.trim()) {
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
    lastFinishReason = payload.choices?.[0]?.finish_reason ?? lastFinishReason;
    finalText = payload.choices?.[0]?.message?.content ?? '';
  }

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
  if (!firstTokenRecorded) {
    input.onFirstToken?.(elapsedMs);
  }

  return {
    rawText: finalText,
    model: input.model,
    timeToFirstTokenMs: elapsedMs,
    streamed: res.streamed && accumulatedStreamText.length > 0,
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
