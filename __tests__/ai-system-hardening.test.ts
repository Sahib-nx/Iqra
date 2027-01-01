import { generateWithGemini } from '@/features/ai/adapters/geminiAdapter';
import { generateWithNvidia } from '@/features/ai/adapters/nvidiaAdapter';
import { formatMessageSourceMeta } from '@/features/ai/conversationEngine';
import { buildExplainPrompt } from '@/features/ai/promptBuilder';
import { createAiRouter } from '@/features/ai/router';
import {
  AiProviderError,
  type AiSourceContext,
  type AiUserSettings,
} from '@/features/ai/types';
import { parseOcrJsonResponse } from '@/features/ocr/ocrService';
import {
  improvePunctuationWithGemini,
  translateTextWithGemini,
} from '@/features/voice/voiceAiService';

const mockRunRoutedAiTask = jest.fn();
jest.mock('@/features/ai/sharedRouter', () => ({
  runRoutedAiTask: (...args: unknown[]) => mockRunRoutedAiTask(...args),
}));

const BASE_SETTINGS: AiUserSettings = {
  geminiEnabled: true,
  nvidiaEnabled: true,
  allowFallbackOnInvalidKey: false,
  geminiModel: 'gemini-3.5-flash-lite',
  nvidiaModel: 'z-ai/glm-5.3-flash',
  defaultLanguage: 'en',
};

const BASE_CONTEXT: AiSourceContext = {
  bookId: 'book-1',
  bookTitle: 'Ar-Raheeq Al-Makhtum',
  bookAuthor: 'Safiur Rahman Mubarakpuri',
  bookEdition: 'Darussalam 2002',
  chapterLabel: 'Chapter 3',
  locatorType: 'pdf_page',
  locatorValue: '42',
  selectedText: 'First paragraph about sabr.\n\nSecond paragraph about taqwa.',
};

const VALID_EXPLAIN_JSON = JSON.stringify({
  meaning_in_context: 'Steadfastness with trust in Allah.',
  simple_explanation: 'Staying patient and principled during hardship.',
  example: 'Keeping calm when a plan changes unexpectedly.',
  important_terms: [{ term: 'صَبْر (sabr)', meaning: 'Steadfast patience', language: 'ar' }],
  source_claims: [
    {
      claim: 'The passage connects patience with resolve.',
      basis: 'provided_passage',
      reference: null,
      verification: 'not_applicable',
    },
  ],
  uncertainty_note: null,
  follow_up_questions: ['How does sabr relate to tawakkul?'],
  scholar_referral_note: null,
});

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class MockXhr {
  static lastInstance: MockXhr | null = null;
  static nextBehavior: ((xhr: MockXhr) => void) | null = null;

  status = 200;
  responseText = '';
  headers: Record<string, string> = {};
  sentBody = '';
  url = '';
  aborted = false;
  onprogress: (() => void) | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private respHeaders: Record<string, string> = { 'content-type': 'text/event-stream' };

  constructor() {
    MockXhr.lastInstance = this;
  }

  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  getResponseHeader(name: string) {
    return this.respHeaders[name.toLowerCase()] ?? null;
  }
  setResponseHeader(name: string, val: string) {
    this.respHeaders[name.toLowerCase()] = val;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  send(body: string | null) {
    this.sentBody = body ?? '';
    MockXhr.nextBehavior?.(this);
  }
}

describe('AI system hardening', () => {
  const originalXhr = global.XMLHttpRequest;
  const originalFetch = global.fetch;

  beforeEach(() => {
    mockRunRoutedAiTask.mockReset();
    global.XMLHttpRequest = MockXhr as unknown as typeof XMLHttpRequest;
    MockXhr.nextBehavior = null;
    MockXhr.lastInstance = null;
  });

  afterEach(() => {
    global.XMLHttpRequest = originalXhr;
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it('scopes concurrent requests so unrelated tasks do not cancel each other', async () => {
    const explainDef = createDeferred<{ rawText: string; model: string; timeToFirstTokenMs: number; streamed: boolean }>();
    const ocrDef = createDeferred<{ rawText: string; model: string; timeToFirstTokenMs: number; streamed: boolean }>();

    const router = createAiRouter({
      getKey: async (p) => (p === 'gemini' ? 'gem-key' : 'nv-key'),
      callGemini: async (input) => {
        if (input.prompt.promptVersion === 'ocr_extract') {
          return ocrDef.promise;
        }
        return explainDef.promise;
      },
      callNvidia: async () => {
        throw new Error('Unexpected NVIDIA call');
      },
    });

    const explainPromise = router.explain({
      requestId: 'explain-1',
      scopeKey: 'explain_sheet:book-1',
      task: 'explain_selection',
      context: BASE_CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: BASE_SETTINGS,
    });

    const ocrPromise = router.executeTask({
      requestId: 'ocr-1',
      scopeKey: 'ocr_extract',
      taskName: 'ocr_extract',
      modality: 'vision',
      systemPrompt: 'OCR',
      userPrompt: 'Extract',
      maxOutputTokens: 500,
      settings: BASE_SETTINGS,
    });

    // Resolve both out of order — neither should be falsely cancelled
    ocrDef.resolve({
      rawText: '{"extracted_text":"Bismillah","detected_script":"en","warnings":[]}',
      model: 'gemini-3.5-flash-lite',
      timeToFirstTokenMs: 120,
      streamed: false,
    });
    explainDef.resolve({
      rawText: VALID_EXPLAIN_JSON,
      model: 'gemini-3.5-flash-lite',
      timeToFirstTokenMs: 150,
      streamed: false,
    });

    const [ocrRes, explainRes] = await Promise.all([ocrPromise, explainPromise]);
    expect(ocrRes.rawText).toContain('Bismillah');
    expect(explainRes.data.meaning_in_context).toContain('Steadfastness');
  });

  it('supersedes stale requests within the SAME scope key', async () => {
    const first = createDeferred<{ rawText: string; model: string; timeToFirstTokenMs: number; streamed: boolean }>();
    const second = createDeferred<{ rawText: string; model: string; timeToFirstTokenMs: number; streamed: boolean }>();
    let count = 0;

    const router = createAiRouter({
      getKey: async () => 'gem-key',
      callGemini: async () => {
        count += 1;
        return count === 1 ? first.promise : second.promise;
      },
      callNvidia: async () => {
        throw new Error('Unexpected fallback');
      },
    });

    const p1 = router.explain({
      requestId: 'r1',
      scopeKey: 'explain_sheet:book-1',
      task: 'explain_selection',
      context: BASE_CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: BASE_SETTINGS,
    });
    const p2 = router.explain({
      requestId: 'r2',
      scopeKey: 'explain_sheet:book-1',
      task: 'explain_selection',
      context: BASE_CONTEXT,
      language: 'ur',
      detail: 'simple',
      settings: BASE_SETTINGS,
    });

    first.resolve({ rawText: VALID_EXPLAIN_JSON, model: 'gemini-3.5-flash-lite', timeToFirstTokenMs: 50, streamed: false });
    second.resolve({ rawText: VALID_EXPLAIN_JSON, model: 'gemini-3.5-flash-lite', timeToFirstTokenMs: 80, streamed: false });

    await expect(p1).rejects.toMatchObject({ kind: 'cancelled' });
    await expect(p2).resolves.toMatchObject({ provider: 'gemini' });
  });

  it('does NOT silently fall back to NVIDIA after partial stream chunks arrived', async () => {
    const callNvidia = jest.fn();
    const router = createAiRouter({
      getKey: async () => 'test-key',
      sleep: async () => undefined,
      callGemini: async (input) => {
        input.onPhase?.('receiving');
        input.onStreamDelta?.('partial text', 12);
        throw new AiProviderError({
          kind: 'timeout',
          provider: 'gemini',
          message: 'Stream dropped',
        });
      },
      callNvidia,
    });

    await expect(
      router.explain({
        requestId: 'stream-drop-1',
        task: 'explain_selection',
        context: BASE_CONTEXT,
        language: 'en',
        detail: 'simple',
        settings: BASE_SETTINGS,
        enableStreaming: true,
      })
    ).rejects.toMatchObject({
      kind: 'timeout',
      message: expect.stringContaining('stopped mid-stream'),
    });

    expect(callNvidia).not.toHaveBeenCalled();
  });

  it('reports clearly when both providers fail during explain() fallback', async () => {
    const router = createAiRouter({
      getKey: async () => 'test-key',
      sleep: async () => undefined,
      callGemini: async () => {
        throw new AiProviderError({
          kind: 'quota_exhausted',
          provider: 'gemini',
          statusCode: 429,
          message: 'Gemini quota reached',
        });
      },
      callNvidia: async () => {
        throw new AiProviderError({
          kind: 'malformed_output',
          provider: 'nvidia',
          message: 'Bad output',
        });
      },
    });

    await expect(
      router.explain({
        requestId: 'both-fail',
        task: 'explain_selection',
        context: BASE_CONTEXT,
        language: 'en',
        detail: 'simple',
        settings: BASE_SETTINGS,
      })
    ).rejects.toMatchObject({
      kind: 'malformed_output',
      message: expect.stringContaining('Both Gemini and NVIDIA failed'),
    });
  });

  it('omits JSON responseMimeType when expectJson=false on Gemini and records actual TTFT', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2027-01-01T00:00:00.000Z'));

    MockXhr.nextBehavior = (xhr) => {
      xhr.status = 200;
      setTimeout(() => {
        xhr.responseText =
          'data: {"candidates":[{"content":{"parts":[{"text":"First "}]}}]}\n\n';
        xhr.onprogress?.();
      }, 200);
      setTimeout(() => {
        xhr.responseText +=
          'data: {"candidates":[{"content":{"parts":[{"text":"reply."}]},"finishReason":"STOP"}]}\n\n';
        xhr.onload?.();
      }, 1500);
    };

    const promise = generateWithGemini({
      apiKey: 'gem-key',
      model: 'gemini-3.5-flash-lite',
      prompt: { promptVersion: 'reading_conversation', systemPrompt: 'sys', userPrompt: 'hi' },
      maxOutputTokens: 500,
      timeoutMs: 10_000,
      enableStreaming: true,
      expectJson: false,
    });

    const body = JSON.parse(MockXhr.lastInstance!.sentBody);
    expect(body.generationConfig.responseMimeType).toBeUndefined();

    await jest.advanceTimersByTimeAsync(1600);
    const out = await promise;
    expect(out.rawText).toBe('First reply.');
    expect(out.streamed).toBe(true);
    expect(out.timeToFirstTokenMs).toBe(200);
  });

  it('reports safety-blocked / empty Gemini SSE stream without calling JSON.parse on SSE text', async () => {
    MockXhr.nextBehavior = (xhr) => {
      xhr.status = 200;
      xhr.responseText =
        'data: {"candidates":[{"finishReason":"SAFETY","content":{"parts":[]}}]}\n\n';
      xhr.onprogress?.();
      xhr.onload?.();
    };

    await expect(
      generateWithGemini({
        apiKey: 'gem-key',
        model: 'gemini-3.5-flash-lite',
        prompt: { promptVersion: 'reading_conversation', systemPrompt: 'sys', userPrompt: 'hi' },
        maxOutputTokens: 500,
        timeoutMs: 5_000,
        enableStreaming: true,
        expectJson: false,
      })
    ).rejects.toMatchObject({
      kind: 'malformed_output',
      message: expect.stringContaining('safety or recitation filters'),
    });
  });

  it('records actual first-token latency (not total elapsed time) on NVIDIA GLM-5.3-Flash', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2027-01-01T00:00:00.000Z'));

    MockXhr.nextBehavior = (xhr) => {
      xhr.status = 200;
      setTimeout(() => {
        xhr.responseText =
          'data: {"choices":[{"delta":{"reasoning_content":"thinking..."}}]}\n\n';
        xhr.onprogress?.();
      }, 100);
      setTimeout(() => {
        xhr.responseText +=
          'data: {"choices":[{"delta":{"content":"Salam "}}]}\n\n';
        xhr.onprogress?.();
      }, 450);
      setTimeout(() => {
        xhr.responseText +=
          'data: {"choices":[{"delta":{"content":"reader."},"finish_reason":"stop"}]}\n\n';
        xhr.onload?.();
      }, 2200);
    };

    const promise = generateWithNvidia({
      apiKey: 'nv-key',
      model: 'z-ai/glm-5.3-flash',
      prompt: { promptVersion: 'reading_conversation', systemPrompt: 'sys', userPrompt: 'hi' },
      maxOutputTokens: 600,
      timeoutMs: 10_000,
      enableStreaming: true,
      expectJson: false,
    });

    const payload = JSON.parse(MockXhr.lastInstance!.sentBody);
    expect(payload.model).toBe('z-ai/glm-5.3-flash');
    expect(payload.reasoning_effort).toBe('low');

    await jest.advanceTimersByTimeAsync(2300);
    const out = await promise;
    expect(out.rawText).toBe('Salam reader.');
    expect(out.timeToFirstTokenMs).toBe(450);
  });

  it('preserves paragraph breaks and includes rolling contextSummary in buildExplainPrompt', () => {
    const built = buildExplainPrompt({
      task: 'reading_followup',
      context: BASE_CONTEXT,
      language: 'en',
      detail: 'simple',
      followUpQuestion: 'What does paragraph 2 add?',
      contextSummary: 'Earlier on p. 41 we discussed niyyah.',
      history: [{ role: 'user', content: 'Define sabr' }],
    });

    expect(built.userPrompt).toContain(
      'First paragraph about sabr.\n\nSecond paragraph about taqwa.'
    );
    expect(built.userPrompt).toContain('Earlier summary: Earlier on p. 41 we discussed niyyah.');
  });

  it('formats unique book, edition, chapter, and page source metadata cleanly', () => {
    expect(
      formatMessageSourceMeta({
        bookTitle: 'Ar-Raheeq',
        bookEdition: 'Darussalam',
        chapterLabel: 'Chapter 3',
        pageLabel: 'p. 42',
      })
    ).toBe('Ar-Raheeq · Darussalam · Chapter 3 · p. 42');

    expect(
      formatMessageSourceMeta({
        bookTitle: 'Ar-Raheeq',
        chapterLabel: 'p. 42',
        pageLabel: 'p. 42',
      })
    ).toBe('Ar-Raheeq · p. 42');
  });

  it('attributes OCR malformed JSON errors to the actual provider used', () => {
    expect(() =>
      parseOcrJsonResponse({
        rawText: '{"extracted_text": ',
        model: 'nvidia:z-ai/glm-5.3-flash',
        latencyMs: 500,
        provider: 'nvidia',
      })
    ).toThrow(AiProviderError);

    try {
      parseOcrJsonResponse({
        rawText: '{"extracted_text": ',
        model: 'nvidia:z-ai/glm-5.3-flash',
        latencyMs: 500,
        provider: 'nvidia',
      });
    } catch (err) {
      expect(err).toBeInstanceOf(AiProviderError);
      expect((err as AiProviderError).provider).toBe('nvidia');
      expect((err as AiProviderError).kind).toBe('malformed_output');
    }
  });

  it('wraps malformed JSON in voice punctuation and translation as AiProviderError', async () => {
    mockRunRoutedAiTask.mockResolvedValueOnce({
      rawText: '{"punctuated": broken}',
      provider: 'nvidia',
      model: 'z-ai/glm-5.3-flash',
      usedFallback: true,
      fallbackReason: null,
      latencyMs: 200,
      timeToFirstTokenMs: 100,
      streamed: false,
    });

    await expect(
      improvePunctuationWithGemini({
        sourceText: 'sabr karo',
        spokenLanguage: 'ur',
        outputScript: 'roman_urdu',
      })
    ).rejects.toMatchObject({ kind: 'malformed_output', provider: 'nvidia' });

    mockRunRoutedAiTask.mockResolvedValueOnce({
      rawText: '{"translated_text": invalid}',
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      usedFallback: false,
      fallbackReason: null,
      latencyMs: 180,
      timeToFirstTokenMs: 90,
      streamed: false,
    });

    await expect(
      translateTextWithGemini({
        sourceText: 'صبر کرو',
        direction: 'to_en',
      })
    ).rejects.toMatchObject({ kind: 'malformed_output', provider: 'gemini' });
  });
});
