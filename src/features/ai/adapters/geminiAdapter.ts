import { GEMINI_API_BASE } from '../modelRegistry';
import type { BuiltPrompt } from '../promptBuilder';
import { AiProviderError } from '../types';
import {
  executeJsonRequest,
  executeXhrRequest,
  mapHttpStatusToError,
  type StreamPhase,
} from './sseTransport';

export interface InlineMediaPart {
  mimeType: string;
  data: string;
}

export interface ProviderGenerateInput {
  apiKey: string;
  model: string;
  prompt: BuiltPrompt;
  maxOutputTokens: number;
  timeoutMs: number;
  inlineMedia?: InlineMediaPart;
  enableStreaming?: boolean;
  signal?: AbortSignal;
  onPhase?: (phase: StreamPhase) => void;
  onFirstToken?: (ttftMs: number) => void;
  onStreamDelta?: (deltaText: string, totalChars: number) => void;
}

export interface ProviderGenerateOutput {
  rawText: string;
  model: string;
  timeToFirstTokenMs: number | null;
  streamed: boolean;
}

interface GeminiResponsePayload {
  candidates?: {
    finishReason?: string;
    content?: {
      parts?: { text?: string }[];
    };
  }[];
  error?: { message?: string };
}

function extractGeminiText(payload: GeminiResponsePayload): string {
  const parts = payload.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) {
    return '';
  }
  return parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('');
}

/**
 * Gemini Developer API adapter.
 * Uses `x-goog-api-key` header (keeps key out of URLs/logs) and XHR SSE streaming
 * with graceful fallback to complete JSON responses if SSE is unavailable.
 */
export async function generateWithGemini(
  input: ProviderGenerateInput
): Promise<ProviderGenerateOutput> {
  const startMs = Date.now();
  input.onPhase?.('connecting');

  const modelId = encodeURIComponent(input.model.trim());
  const useStreaming = Boolean(input.enableStreaming && !input.inlineMedia);
  const url = useStreaming
    ? `${GEMINI_API_BASE}/${modelId}:streamGenerateContent?alt=sse`
    : `${GEMINI_API_BASE}/${modelId}:generateContent`;

  const isFlashLite = input.model.includes('flash-lite');
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: input.maxOutputTokens,
    responseMimeType: 'application/json',
    thinkingConfig: {
      // gemini-3.5-flash-lite defaults to fast MINIMAL; gemini-3.8-flash uses LOW.
      thinkingLevel: isFlashLite ? 'MINIMAL' : 'LOW',
    },
  };
  // Official Gemini 3.5 Flash-Lite docs: custom temperature is ignored or errors.
  if (!isFlashLite) {
    generationConfig.temperature = 0.2;
  }

  const userParts: Record<string, unknown>[] = [{ text: input.prompt.userPrompt }];
  if (input.inlineMedia) {
    userParts.push({
      inline_data: {
        mime_type: input.inlineMedia.mimeType,
        data: input.inlineMedia.data,
      },
    });
  }

  const body = JSON.stringify({
    system_instruction: {
      parts: [{ text: input.prompt.systemPrompt }],
    },
    contents: [
      {
        role: 'user',
        parts: userParts,
      },
    ],
    generationConfig,
  });

  let accumulatedStreamText = '';
  let lastFinishReason: string | undefined;
  let firstTokenRecorded = false;

  const res = useStreaming
    ? await executeXhrRequest('gemini', {
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': input.apiKey,
          Accept: 'text/event-stream, application/json',
        },
        body,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
        onSseDataLine: (line) => {
          try {
            const chunk = JSON.parse(line) as GeminiResponsePayload;
            const delta = extractGeminiText(chunk);
            if (chunk.candidates?.[0]?.finishReason) {
              lastFinishReason = chunk.candidates[0].finishReason;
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
            // Ignore incomplete SSE frames until stream finalizes
          }
        },
      })
    : await executeJsonRequest('gemini', {
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': input.apiKey,
          Accept: 'application/json',
        },
        body,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
      });

  if (res.status < 200 || res.status >= 300) {
    throw mapHttpStatusToError({
      provider: 'gemini',
      status: res.status,
      retryAfterMs: res.retryAfterMs,
      bodyText: res.rawText,
    });
  }

  input.onPhase?.('validating');

  let finalText = accumulatedStreamText;
  if (!res.streamed || !finalText.trim()) {
    let payload: GeminiResponsePayload;
    try {
      payload = JSON.parse(res.rawText) as GeminiResponsePayload;
    } catch {
      throw new AiProviderError({
        kind: 'malformed_output',
        provider: 'gemini',
        message: 'Gemini returned an unreadable response. Please retry.',
      });
    }
    lastFinishReason = payload.candidates?.[0]?.finishReason ?? lastFinishReason;
    finalText = extractGeminiText(payload);
  }

  if (!finalText.trim()) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: 'gemini',
      message:
        lastFinishReason === 'MAX_TOKENS'
          ? 'Gemini ran out of output space before finishing. Tap Retry or choose Shorter.'
          : 'Gemini returned an empty response. Please retry.',
    });
  }

  if (lastFinishReason === 'MAX_TOKENS' && !finalText.trim().endsWith('}')) {
    throw new AiProviderError({
      kind: 'malformed_output',
      provider: 'gemini',
      message:
        'Gemini stopped at the output limit before completing the answer. Tap Retry or choose Shorter.',
    });
  }

  const elapsedMs = Math.max(0, Date.now() - startMs);
  if (!firstTokenRecorded) {
    input.onFirstToken?.(elapsedMs);
  }

  return {
    rawText: finalText,
    model: input.model,
    timeToFirstTokenMs: firstTokenRecorded ? elapsedMs : elapsedMs,
    streamed: res.streamed && accumulatedStreamText.length > 0,
  };
}

/**
 * Lightweight connectivity & key validity test using GET /v1beta/models/{model}.
 * Never sends book content or logs the API key.
 */
export async function testGeminiConnection(params: {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; latencyMs: number } | { ok: false; error: AiProviderError }> {
  const start = Date.now();
  const modelId = encodeURIComponent(params.model.trim());
  try {
    const res = await executeJsonRequest('gemini', {
      url: `${GEMINI_API_BASE}/${modelId}`,
      method: 'GET',
      headers: {
        'x-goog-api-key': params.apiKey,
        Accept: 'application/json',
      },
      timeoutMs: params.timeoutMs ?? 12_000,
      signal: params.signal,
    });
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false,
        error: mapHttpStatusToError({
          provider: 'gemini',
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
        provider: 'gemini',
        message: 'Could not reach Gemini. Check your network connection.',
      }),
    };
  }
}
