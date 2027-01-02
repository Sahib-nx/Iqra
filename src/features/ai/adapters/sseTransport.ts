import { redactString } from '@/core/logger';
import { AiProviderError, type AiProviderId } from '../types';

export type StreamPhase = 'connecting' | 'receiving' | 'validating';

export interface HttpStreamRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  /** Optional tighter timeout before any bytes/SSE data arrive on slow/stalled streams */
  firstTokenTimeoutMs?: number;
  signal?: AbortSignal;
  /**
   * Return `true` when actual useful answer content (not reasoning/keep-alive/whitespace)
   * arrived to clear firstTokenTimer, or return an `AiProviderError` to fail & abort immediately.
   */
  onSseDataLine?: (data: string) => boolean | AiProviderError | void;
}

export interface HttpStreamResponse {
  status: number;
  contentType: string;
  retryAfterMs: number | null;
  rawText: string;
  streamed: boolean;
}

export function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 15 * 60 * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    return diff > 0 ? Math.min(diff, 15 * 60 * 1000) : 0;
  }
  return null;
}

/**
 * Strips any potential API key echoes from upstream error messages before
 * surfacing them to the UI or error logs.
 */
export function sanitizeErrorMessage(raw: string, fallback: string): string {
  const cleaned = redactString(raw).replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return fallback;
  }
  return cleaned.length > 220 ? `${cleaned.slice(0, 220).trimEnd()}…` : cleaned;
}

export function mapHttpStatusToError(params: {
  provider: AiProviderId;
  status: number;
  retryAfterMs: number | null;
  bodyText: string;
}): AiProviderError {
  const { provider, status, retryAfterMs, bodyText } = params;
  const providerName = provider === 'gemini' ? 'Gemini' : 'NVIDIA NIM';

  let upstreamMsg = '';
  try {
    const json = JSON.parse(bodyText) as {
      error?: { message?: string } | string;
      message?: string;
      detail?: string;
    };
    if (typeof json.error === 'string') {
      upstreamMsg = json.error;
    } else if (json.error && typeof json.error.message === 'string') {
      upstreamMsg = json.error.message;
    } else if (typeof json.message === 'string') {
      upstreamMsg = json.message;
    } else if (typeof json.detail === 'string') {
      upstreamMsg = json.detail;
    }
  } catch {
    // Non-JSON error body
  }

  if (status === 401 || status === 403) {
    return new AiProviderError({
      kind: 'invalid_key',
      provider,
      statusCode: status,
      message: `${providerName} rejected the API key (HTTP ${status}). Check or replace your key in Settings.`,
    });
  }

  if (status === 429) {
    return new AiProviderError({
      kind: 'quota_exhausted',
      provider,
      statusCode: status,
      retryAfterMs,
      message: sanitizeErrorMessage(
        upstreamMsg,
        `${providerName} rate limit or quota reached (HTTP 429).`
      ),
    });
  }

  if (status === 404) {
    return new AiProviderError({
      kind: 'provider_unavailable',
      provider,
      statusCode: status,
      message: sanitizeErrorMessage(
        upstreamMsg,
        `${providerName} model or endpoint was not found (HTTP 404). Verify the selected model in Settings.`
      ),
    });
  }

  if (status === 400 || status === 422) {
    return new AiProviderError({
      kind: 'invalid_request',
      provider,
      statusCode: status,
      message: sanitizeErrorMessage(
        upstreamMsg,
        `${providerName} could not process this request (HTTP ${status}).`
      ),
    });
  }

  if (status >= 500) {
    return new AiProviderError({
      kind: 'server_error',
      provider,
      statusCode: status,
      retryAfterMs,
      message: `${providerName} is temporarily unavailable (HTTP ${status}).`,
    });
  }

  return new AiProviderError({
    kind: 'provider_unavailable',
    provider,
    statusCode: status,
    message: sanitizeErrorMessage(
      upstreamMsg,
      `${providerName} returned an unexpected status (HTTP ${status}).`
    ),
  });
}

/**
 * Reliable Android/Expo Go HTTP JSON request built on standard `fetch` + `AbortController`.
 * Distinguishes caller cancellation cleanly from request timeouts so timeouts
 * are never misreported as "Request cancelled".
 */
export async function executeJsonRequest(
  provider: AiProviderId,
  req: Omit<HttpStreamRequest, 'onSseDataLine'>
): Promise<HttpStreamResponse> {
  if (req.signal?.aborted) {
    throw new AiProviderError({
      kind: 'cancelled',
      provider,
      message: 'Request cancelled.',
    });
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = (): void => {
    controller.abort();
  };

  req.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, req.timeoutMs);

  try {
    const response = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.method === 'POST' ? req.body : undefined,
      signal: controller.signal,
    });

    const rawText = await response.text();
    return {
      status: response.status,
      contentType: response.headers.get('content-type') ?? '',
      retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
      rawText,
      streamed: false,
    };
  } catch {
    if (timedOut) {
      throw new AiProviderError({
        kind: 'timeout',
        provider,
        message: `The ${provider === 'gemini' ? 'Gemini' : 'NVIDIA'} request timed out after ${Math.round(req.timeoutMs / 1000)}s. Check your connection and tap Retry.`,
      });
    }
    if (req.signal?.aborted) {
      throw new AiProviderError({
        kind: 'cancelled',
        provider,
        message: 'Request cancelled.',
      });
    }
    throw new AiProviderError({
      kind: 'network_error',
      provider,
      message: 'Network error. Check your connection and tap Retry.',
    });
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Android/Expo Go compatible progressive streaming HTTP transport built on XMLHttpRequest.
 * Reads `onprogress` SSE chunks incrementally (unlike RN `fetch` which often lacks
 * ReadableStream `body.getReader()` on Android). Falls back seamlessly when the
 * server returns a complete non-SSE JSON payload.
 */
export function executeXhrRequest(
  provider: AiProviderId,
  req: HttpStreamRequest
): Promise<HttpStreamResponse> {
  return new Promise((resolve, reject) => {
    if (req.signal?.aborted) {
      reject(
        new AiProviderError({
          kind: 'cancelled',
          provider,
          message: 'Request cancelled.',
        })
      );
      return;
    }

    const xhr = new XMLHttpRequest();
    let settled = false;
    let lastOffset = 0;
    let lineBuffer = '';
    let streamed = false;

    let receivedAnyData = false;

    const cleanup = (): void => {
      clearTimeout(timer);
      if (firstTokenTimer) {
        clearTimeout(firstTokenTimer);
      }
      req.signal?.removeEventListener('abort', onAbort);
    };

    const fail = (err: AiProviderError): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = (): void => {
      try {
        xhr.abort();
      } catch {
        // Ignore abort race
      }
      fail(
        new AiProviderError({
          kind: 'cancelled',
          provider,
          message: 'Request cancelled.',
        })
      );
    };

    const firstTokenTimer =
      req.firstTokenTimeoutMs && req.firstTokenTimeoutMs < req.timeoutMs
        ? setTimeout(() => {
            if (receivedAnyData) return;
            // Settle as `timeout` BEFORE calling xhr.abort(), because xhr.abort()
            // synchronously fires onabort and would otherwise misreport it as `cancelled`.
            fail(
              new AiProviderError({
                kind: 'timeout',
                provider,
                message: `The ${provider === 'gemini' ? 'Gemini' : 'NVIDIA'} model did not start responding within ${Math.round(req.firstTokenTimeoutMs! / 1000)}s. Tap Retry.`,
              })
            );
            try {
              xhr.abort();
            } catch {
              // Ignore abort race
            }
          }, req.firstTokenTimeoutMs)
        : null;

    const timer = setTimeout(() => {
      fail(
        new AiProviderError({
          kind: 'timeout',
          provider,
          message: `The ${provider === 'gemini' ? 'Gemini' : 'NVIDIA'} request timed out after ${Math.round(req.timeoutMs / 1000)}s.`,
        })
      );
      try {
        xhr.abort();
      } catch {
        // Ignore abort race
      }
    }, req.timeoutMs);

    req.signal?.addEventListener('abort', onAbort);

    const flushSseLines = (isFinal: boolean): void => {
      if (!req.onSseDataLine) return;
      const contentType = xhr.getResponseHeader('content-type') ?? '';
      if (!contentType.toLowerCase().includes('text/event-stream')) {
        return;
      }
      const responseText = xhr.responseText ?? '';
      if (responseText.length > lastOffset) {
        const chunk = responseText.slice(lastOffset);
        lastOffset = responseText.length;
        lineBuffer += chunk;
        streamed = true;
      }

      const dispatchData = (data: string): void => {
        if (settled) return;
        const result = req.onSseDataLine!(data);
        if (result instanceof AiProviderError) {
          fail(result);
          try {
            xhr.abort();
          } catch {
            // Ignore abort race
          }
          return;
        }
        if (result === true && !receivedAnyData) {
          receivedAnyData = true;
          if (firstTokenTimer) {
            clearTimeout(firstTokenTimer);
          }
        }
      };

      let newlineIdx = lineBuffer.indexOf('\n');
      while (newlineIdx !== -1 && !settled) {
        const line = lineBuffer.slice(0, newlineIdx).replace(/\r$/, '').trim();
        lineBuffer = lineBuffer.slice(newlineIdx + 1);
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim();
          if (data && data !== '[DONE]') {
            dispatchData(data);
          }
        }
        newlineIdx = lineBuffer.indexOf('\n');
      }

      if (!settled && isFinal && lineBuffer.trim().startsWith('data:')) {
        const data = lineBuffer.trim().slice(5).trim();
        lineBuffer = '';
        if (data && data !== '[DONE]') {
          dispatchData(data);
        }
      }
    };

    xhr.open(req.method, req.url, true);
    for (const [key, value] of Object.entries(req.headers)) {
      xhr.setRequestHeader(key, value);
    }

    xhr.onprogress = () => {
      if (settled) return;
      try {
        flushSseLines(false);
      } catch {
        // Ignore partial parsing errors during progressive stream
      }
    };

    xhr.onerror = () => {
      fail(
        new AiProviderError({
          kind: 'network_error',
          provider,
          message: 'Network error. Check your connection and try again.',
        })
      );
    };

    xhr.onabort = () => {
      fail(
        new AiProviderError({
          kind: 'cancelled',
          provider,
          message: 'Request cancelled.',
        })
      );
    };

    xhr.onload = () => {
      if (settled) return;
      if (xhr.status === 0) {
        fail(
          new AiProviderError({
            kind: 'network_error',
            provider,
            message: 'Connection dropped before receiving a response. Check your internet and retry.',
          })
        );
        return;
      }
      try {
        flushSseLines(true);
      } catch {
        // Handled below during final validation
      }
      settled = true;
      cleanup();
      resolve({
        status: xhr.status,
        contentType: xhr.getResponseHeader('content-type') ?? '',
        retryAfterMs: parseRetryAfterMs(xhr.getResponseHeader('retry-after')),
        rawText: xhr.responseText ?? '',
        streamed,
      });
    };

    try {
      xhr.send(req.body ?? null);
    } catch {
      fail(
        new AiProviderError({
          kind: 'network_error',
          provider,
          message: 'Could not send request. Check your connection and retry.',
        })
      );
    }
  });
}
