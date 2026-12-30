import { createAiRouter } from '@/features/ai/router';
import { generateWithGemini } from '@/features/ai/adapters/geminiAdapter';
import type { CacheEntry, ExplanationCacheStore } from '@/features/ai/cache';
import {
  mapHttpStatusToError,
  parseRetryAfterMs,
} from '@/features/ai/adapters/sseTransport';
import {
  AiProviderError,
  type AiProviderId,
  type AiSourceContext,
  type AiUserSettings,
} from '@/features/ai/types';

const VALID_JSON = JSON.stringify({
  meaning_in_context: 'Context meaning here.',
  simple_explanation: 'Simple clear explanation.',
  example: null,
  important_terms: [],
  source_claims: [],
  uncertainty_note: null,
  follow_up_questions: [],
  scholar_referral_note: null,
});

const CONTEXT: AiSourceContext = {
  bookId: 'b1',
  bookTitle: 'Riyad as-Salihin',
  bookAuthor: 'Imam al-Nawawi',
  bookEdition: null,
  chapterLabel: 'Chapter 1',
  locatorType: 'epub_cfi',
  locatorValue: 'epubcfi(/6/2!/4/2:0)',
  selectedText: 'Actions are judged by intentions.',
};

const BASE_SETTINGS: AiUserSettings = {
  geminiEnabled: true,
  nvidiaEnabled: true,
  allowFallbackOnInvalidKey: false,
  geminiModel: 'gemini-3.5-flash-lite',
  nvidiaModel: 'z-ai/glm-5.3-flash',
  defaultLanguage: 'en',
};

function createMemoryCache(): ExplanationCacheStore & { size: () => number } {
  const map = new Map<string, CacheEntry>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async set(entry) {
      map.set(entry.cacheKey, entry);
    },
    async clear() {
      map.clear();
    },
    size() {
      return map.size;
    },
  };
}

describe('Phase 2 AI router — Spec §7.2 failover matrix', () => {
  it('throws no_key when neither provider has a key', async () => {
    const router = createAiRouter({
      getKey: async () => null,
      callGemini: jest.fn(),
      callNvidia: jest.fn(),
    });

    await expect(
      router.explain({
        requestId: 'r-nokey',
        task: 'explain_selection',
        context: CONTEXT,
        language: 'en',
        detail: 'simple',
        settings: BASE_SETTINGS,
      })
    ).rejects.toMatchObject({ kind: 'no_key' });
  });

  it('works with Gemini alone when NVIDIA is disabled/unconfigured', async () => {
    const callGemini = jest.fn(async () => ({
      rawText: VALID_JSON,
      model: 'gemini-3.5-flash-lite',
      timeToFirstTokenMs: 120,
      streamed: true,
    }));
    const callNvidia = jest.fn();

    const router = createAiRouter({
      getKey: async (p: AiProviderId) => (p === 'gemini' ? 'AIzaFakeGeminiKey1234' : null),
      callGemini,
      callNvidia,
    });

    const res = await router.explain({
      requestId: 'r-gemini-only',
      task: 'explain_selection',
      context: CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: { ...BASE_SETTINGS, nvidiaEnabled: false },
    });

    expect(res.provider).toBe('gemini');
    expect(res.usedFallback).toBe(false);
    expect(callGemini).toHaveBeenCalledTimes(1);
    expect(callNvidia).not.toHaveBeenCalled();
  });

  it('marks Gemini quota cooldown on 429 and falls back to NVIDIA when configured', async () => {
    let clock = 1_000_000;
    const callGemini = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'quota_exhausted',
        provider: 'gemini',
        statusCode: 429,
        retryAfterMs: 60_000,
        message: 'Rate limit exceeded',
      });
    });
    const callNvidia = jest.fn(async () => ({
      rawText: VALID_JSON,
      model: 'z-ai/glm-5.3-flash',
      timeToFirstTokenMs: 250,
      streamed: true,
    }));

    const router = createAiRouter({
      now: () => clock,
      getKey: async (p: AiProviderId) =>
        p === 'gemini' ? 'AIzaFakeGeminiKey1234' : 'nvapi-FakeNvidiaKey5678',
      callGemini,
      callNvidia,
    });

    const res1 = await router.explain({
      requestId: 'r-429-1',
      task: 'explain_selection',
      context: CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: BASE_SETTINGS,
    });
    expect(res1.provider).toBe('nvidia');
    expect(res1.usedFallback).toBe(true);
    expect(router.isProviderCoolingDown('gemini')).toBe(true);
    expect(callGemini).toHaveBeenCalledTimes(1);

    // Second request during cooldown skips Gemini directly
    const res2 = await router.explain({
      requestId: 'r-429-2',
      task: 'explain_selection',
      context: CONTEXT,
      language: 'en',
      detail: 'shorter',
      settings: BASE_SETTINGS,
    });
    expect(res2.provider).toBe('nvidia');
    expect(callGemini).toHaveBeenCalledTimes(1);

    // After cooldown window passes, Gemini is eligible again
    clock += 61_000;
    expect(router.isProviderCoolingDown('gemini')).toBe(false);
  });

  it('does NOT silently fall back on Gemini 401 unless allowFallbackOnInvalidKey is true', async () => {
    const callGemini = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'invalid_key',
        provider: 'gemini',
        statusCode: 401,
        message: 'Invalid API key',
      });
    });
    const callNvidia = jest.fn(async () => ({
      rawText: VALID_JSON,
      model: 'z-ai/glm-5.3-flash',
      timeToFirstTokenMs: 200,
      streamed: true,
    }));

    const router = createAiRouter({
      getKey: async (p: AiProviderId) =>
        p === 'gemini' ? 'AIzaFakeGeminiKey1234' : 'nvapi-FakeNvidiaKey5678',
      callGemini,
      callNvidia,
    });

    // Opt-in OFF -> must surface invalid_key, no NVIDIA call
    await expect(
      router.explain({
        requestId: 'r-401-off',
        task: 'explain_selection',
        context: CONTEXT,
        language: 'en',
        detail: 'simple',
        settings: { ...BASE_SETTINGS, allowFallbackOnInvalidKey: false },
      })
    ).rejects.toMatchObject({ kind: 'invalid_key' });
    expect(callNvidia).not.toHaveBeenCalled();

    // Opt-in ON -> falls back transparently
    const res = await router.explain({
      requestId: 'r-401-on',
      task: 'explain_selection',
      context: CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: { ...BASE_SETTINGS, allowFallbackOnInvalidKey: true },
    });
    expect(res.provider).toBe('nvidia');
    expect(res.usedFallback).toBe(true);
    expect(callNvidia).toHaveBeenCalledTimes(1);
  });

  it('does NOT blindly retry another provider on 400 invalid_request', async () => {
    const callGemini = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'invalid_request',
        provider: 'gemini',
        statusCode: 400,
        message: 'Bad request',
      });
    });
    const callNvidia = jest.fn();

    const router = createAiRouter({
      getKey: async (p: AiProviderId) =>
        p === 'gemini' ? 'AIzaFakeGeminiKey1234' : 'nvapi-FakeNvidiaKey5678',
      callGemini,
      callNvidia,
    });

    await expect(
      router.explain({
        requestId: 'r-400',
        task: 'explain_selection',
        context: CONTEXT,
        language: 'en',
        detail: 'simple',
        settings: BASE_SETTINGS,
      })
    ).rejects.toMatchObject({ kind: 'invalid_request' });

    expect(callGemini).toHaveBeenCalledTimes(1);
    expect(callNvidia).not.toHaveBeenCalled();
  });

  it('performs 1 bounded retry on 5xx then falls back to NVIDIA', async () => {
    const sleep = jest.fn(async () => undefined);
    const callGemini = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'server_error',
        provider: 'gemini',
        statusCode: 503,
        message: 'Unavailable',
      });
    });
    const callNvidia = jest.fn(async () => ({
      rawText: VALID_JSON,
      model: 'z-ai/glm-5.3-flash',
      timeToFirstTokenMs: 180,
      streamed: true,
    }));

    const router = createAiRouter({
      sleep,
      getKey: async (p: AiProviderId) =>
        p === 'gemini' ? 'AIzaFakeGeminiKey1234' : 'nvapi-FakeNvidiaKey5678',
      callGemini,
      callNvidia,
    });

    const res = await router.explain({
      requestId: 'r-503',
      task: 'explain_selection',
      context: CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: BASE_SETTINGS,
    });

    expect(callGemini).toHaveBeenCalledTimes(2); // initial + 1 bounded retry
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(callNvidia).toHaveBeenCalledTimes(1);
    expect(res.provider).toBe('nvidia');
    expect(res.usedFallback).toBe(true);
  });

  it('caches ONLY complete validated responses and never malformed output', async () => {
    const cache = createMemoryCache();
    let shouldReturnMalformed = true;
    const callGemini = jest.fn(async () => ({
      rawText: shouldReturnMalformed ? '{"meaning_in_context": "truncated' : VALID_JSON,
      model: 'gemini-3.5-flash-lite',
      timeToFirstTokenMs: 90,
      streamed: true,
    }));

    const router = createAiRouter({
      cache,
      getKey: async () => 'AIzaFakeGeminiKey1234',
      callGemini,
    });

    // Malformed attempt -> must throw and leave cache EMPTY
    await expect(
      router.explain({
        requestId: 'r-malformed',
        task: 'explain_selection',
        context: CONTEXT,
        language: 'en',
        detail: 'simple',
        settings: { ...BASE_SETTINGS, nvidiaEnabled: false },
      })
    ).rejects.toMatchObject({ kind: 'malformed_output' });
    expect(cache.size()).toBe(0);

    // Valid attempt -> caches cleanly
    shouldReturnMalformed = false;
    const res1 = await router.explain({
      requestId: 'r-valid-1',
      task: 'explain_selection',
      context: CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: { ...BASE_SETTINGS, nvidiaEnabled: false },
    });
    expect(res1.fromCache).toBe(false);
    expect(cache.size()).toBe(1);

    // Subsequent identical request hits cache without calling provider
    const res2 = await router.explain({
      requestId: 'r-valid-2',
      task: 'explain_selection',
      context: CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: { ...BASE_SETTINGS, nvidiaEnabled: false },
    });
    expect(res2.fromCache).toBe(true);
    expect(callGemini).toHaveBeenCalledTimes(2);
  });

  it('discards stale responses when superseded or aborted', async () => {
    let resolveFirst!: (val: { rawText: string; model: string; timeToFirstTokenMs: number; streamed: boolean }) => void;
    let firstCallStarted!: () => void;
    const firstCallReady = new Promise<void>((resolve) => {
      firstCallStarted = resolve;
    });
    let callCount = 0;

    const callGemini = jest.fn(
      (input: { signal?: AbortSignal }) =>
        new Promise<{ rawText: string; model: string; timeToFirstTokenMs: number; streamed: boolean }>(
          (resolve) => {
            callCount += 1;
            if (callCount === 1) {
              resolveFirst = resolve;
              firstCallStarted();
            } else {
              resolve({
                rawText: VALID_JSON,
                model: 'gemini-3.5-flash-lite',
                timeToFirstTokenMs: 40,
                streamed: true,
              });
            }
            void input;
          }
        )
    );

    const router = createAiRouter({
      getKey: async () => 'AIzaFakeGeminiKey1234',
      callGemini,
    });

    const p1 = router.explain({
      requestId: 'req-old',
      task: 'explain_selection',
      context: CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: { ...BASE_SETTINGS, nvidiaEnabled: false },
    });

    await firstCallReady;

    const p2 = router.explain({
      requestId: 'req-new',
      task: 'explain_selection',
      context: CONTEXT,
      language: 'ur',
      detail: 'simple',
      settings: { ...BASE_SETTINGS, nvidiaEnabled: false },
    });

    const res2 = await p2;
    expect(res2.provider).toBe('gemini');

    // Late resolution of old request must be rejected as cancelled/stale
    resolveFirst({
      rawText: VALID_JSON,
      model: 'gemini-3.5-flash-lite',
      timeToFirstTokenMs: 999,
      streamed: true,
    });
    await expect(p1).rejects.toMatchObject({ kind: 'cancelled' });
  });

  it('sanitizes HTTP error messages and parses Retry-After cleanly', () => {
    expect(parseRetryAfterMs('12')).toBe(12_000);
    expect(parseRetryAfterMs(null)).toBeNull();

    const err = mapHttpStatusToError({
      provider: 'gemini',
      status: 429,
      retryAfterMs: 5_000,
      bodyText: JSON.stringify({
        error: { message: 'Quota exceeded for key AIzaSySecretValueThatShouldRedact123456' },
      }),
    });
    expect(err.kind).toBe('quota_exhausted');
    expect(err.retryAfterMs).toBe(5_000);
    expect(err.message).not.toContain('AIzaSySecretValue');
    expect(err.message).toContain('[REDACTED]');
  });

  it('sends generateContent without temperature and with MINIMAL thinking for gemini-3.5-flash-lite', async () => {
    const origFetch = global.fetch;
    const mockFetch = jest.fn(async (_url: string, _init?: RequestInit) => ({
      status: 200,
      headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
      text: async () =>
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: VALID_JSON }] },
            },
          ],
        }),
    }));
    global.fetch = mockFetch as unknown as typeof fetch;

    try {
      const out = await generateWithGemini({
        apiKey: 'AIzaFakeGeminiKey1234',
        model: 'gemini-3.5-flash-lite',
        prompt: {
          promptVersion: '1.0',
          systemPrompt: 'sys',
          userPrompt: 'usr',
        },
        maxOutputTokens: 1800,
        timeoutMs: 10_000,
      });

      expect(out.rawText).toBe(VALID_JSON);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [calledUrl, calledInit] = mockFetch.mock.calls[0]!;
      expect(String(calledUrl)).toContain('/gemini-3.5-flash-lite:generateContent');
      const body = JSON.parse(String(calledInit?.body)) as {
        generationConfig: Record<string, unknown> & { thinkingConfig?: { thinkingLevel?: string } };
      };
      expect(body.generationConfig.temperature).toBeUndefined();
      expect(body.generationConfig.thinkingConfig?.thinkingLevel).toBe('MINIMAL');
      expect(body.generationConfig.responseMimeType).toBe('application/json');
    } finally {
      global.fetch = origFetch;
    }
  });
});
