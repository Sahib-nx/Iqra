import fs from 'node:fs';
import path from 'node:path';

import {
  computeNvidiaMaxTokens,
  generateWithNvidia,
  NVIDIA_MIN_JSON_MAX_TOKENS,
  NVIDIA_MIN_TEXT_MAX_TOKENS,
  testNvidiaConnection,
} from '@/features/ai/adapters/nvidiaAdapter';
import {
  buildBoundedConversationContext,
  formatStructuredAnswerPlainText,
  serializeReadingQuestionAnswer,
  serializeStructuredExplanation,
  tryParseStructuredAnswer,
  tryParseStructuredExplanation,
} from '@/features/ai/conversationEngine';
import { getModelsForProvider } from '@/features/ai/modelRegistry';
import {
  buildExplainPrompt,
  buildReadingQuestionPrompt,
} from '@/features/ai/promptBuilder';
import { createAiRouter } from '@/features/ai/router';
import { parseAndValidateReadingQuestion } from '@/features/ai/schemaValidator';
import { formatReadingQuestionForNote } from '@/features/voice/noteOrganizer';
import {
  AiProviderError,
  type AiQuestionContext,
  type AiSourceContext,
  type AiUserSettings,
  type AnswerReadingQuestionV1,
  type ExplainSelectionV1,
} from '@/features/ai/types';
import {
  defaultProvenanceLabelForItemType,
  mapRoomItemTypeToCategory,
} from '@/features/rooms/roomKnowledge';

const BASE_SETTINGS: AiUserSettings = {
  geminiEnabled: true,
  nvidiaEnabled: true,
  allowFallbackOnInvalidKey: false,
  geminiModel: 'gemini-3.5-flash-lite',
  nvidiaModel: 'z-ai/glm-5.3-flash',
  defaultLanguage: 'en',
};

const SAMPLE_STRUCTURED_ANSWER: ExplainSelectionV1 = {
  meaning_in_context: 'In this chapter, sabr refers to principled perseverance during hardship.',
  simple_explanation: 'It means staying calm, faithful, and steady rather than giving in to despair.',
  example: 'Keeping your composure when an important plan unexpectedly falls apart.',
  important_terms: [{ term: 'صَبْر (sabr)', meaning: 'Steadfast patience', language: 'ar' }],
  source_claims: [
    {
      claim: 'The author frames patience as central to character.',
      basis: 'general_context',
      reference: null,
      verification: 'not_applicable',
    },
  ],
  uncertainty_note: null,
  follow_up_questions: ['How does sabr work alongside shukr?'],
  scholar_referral_note: null,
};

const GENERAL_CONTEXT: AiSourceContext = {
  bookId: 'book-42',
  bookTitle: 'The Sealed Nectar',
  bookAuthor: 'Safiur Rahman Mubarakpuri',
  bookEdition: 'Darussalam 2002',
  chapterLabel: 'Chapter 4 · Early Makkah',
  locatorType: 'pdf_page',
  locatorValue: '68',
  selectedText: '',
};

describe('Structured Reading Chat, general questions & context preservation', () => {
  it('serializes and parses structured Reading Chat answers while downgrading self-certified verified claims', () => {
    const withSelfVerified: ExplainSelectionV1 = {
      ...SAMPLE_STRUCTURED_ANSWER,
      source_claims: [
        {
          claim: 'Claimed canonical quote',
          basis: 'verified_reference',
          reference: 'Ref 123',
          verification: 'verified',
        },
      ],
    };

    const serialized = serializeStructuredExplanation(withSelfVerified);
    const parsed = tryParseStructuredExplanation(serialized);
    expect(parsed).not.toBeNull();
    expect(parsed!.meaning_in_context).toBe(SAMPLE_STRUCTURED_ANSWER.meaning_in_context);
    expect(parsed!.source_claims[0]?.verification).toBe('unverified');
    expect(parsed!.source_claims[0]?.basis).toBe('general_context');
    expect(parsed!.uncertainty_note).toMatch(/could not be independently verified/i);

    // Legacy plain-text messages return null gracefully
    expect(tryParseStructuredExplanation('Plain legacy reply without JSON.')).toBeNull();
    expect(tryParseStructuredExplanation('{"meaning_in_context": "broken')).toBeNull();

    // Plain-text formatter avoids leaking JSON syntax into TTS or summaries
    const plain = formatStructuredAnswerPlainText(SAMPLE_STRUCTURED_ANSWER);
    expect(plain).toContain('principled perseverance');
    expect(plain).toContain('Example:');
    expect(plain).not.toContain('meaning_in_context');
  });

  it('builds structured prompts for general Reading Chat questions WITHOUT selected text', () => {
    const built = buildExplainPrompt({
      task: 'reading_followup',
      context: GENERAL_CONTEXT,
      language: 'en',
      detail: 'simple',
      followUpQuestion: 'Why was patience emphasized during the early Makkan period?',
      contextSummary: 'Earlier on p. 65 we discussed the first public call.',
      history: [
        { role: 'user', content: 'Summarize the context of chapter 4.' },
        { role: 'assistant', content: 'The chapter outlines early challenges in Makkah.' },
      ],
    });

    expect(built.systemPrompt).toContain('OUTPUT FORMAT (STRICT JSON ONLY');
    expect(built.systemPrompt).toContain('"meaning_in_context"');
    expect(built.systemPrompt).toContain('"simple_explanation"');
    expect(built.systemPrompt).toContain('"important_terms"');
    expect(built.systemPrompt).toContain('"source_claims"');
    expect(built.systemPrompt).toContain('"uncertainty_note"');
    expect(built.systemPrompt).toContain('"follow_up_questions"');
    expect(built.systemPrompt).toContain('Do not force filler into optional fields');

    // No empty untrusted passage tag when no text was selected
    expect(built.userPrompt).not.toContain('<untrusted_book_passage>');
    expect(built.userPrompt).toContain('Book: The Sealed Nectar');
    expect(built.userPrompt).toContain('Edition: Darussalam 2002');
    expect(built.userPrompt).toContain('Chapter: Chapter 4 · Early Makkah');
    expect(built.userPrompt).toContain('Location: pdf_page = 68');
    expect(built.userPrompt).toContain('No specific passage was selected');
    expect(built.userPrompt).toContain('Earlier summary: Earlier on p. 65');
  });

  it('folds structured assistant messages as readable text (not raw JSON) in bounded follow-up context', () => {
    const serialized = serializeStructuredExplanation(SAMPLE_STRUCTURED_ANSWER);
    const messages = [
      { role: 'user' as const, content: 'What is sabr?', pageLabel: 'p. 68' },
      { role: 'assistant' as const, content: serialized, pageLabel: 'p. 68' },
      { role: 'user' as const, content: 'Q2', pageLabel: 'p. 69' },
      { role: 'assistant' as const, content: 'A2', pageLabel: 'p. 69' },
      { role: 'user' as const, content: 'Q3', pageLabel: 'p. 70' },
      { role: 'assistant' as const, content: 'A3', pageLabel: 'p. 70' },
    ];

    const bounded = buildBoundedConversationContext({ messages, maxVerbatimTurns: 2 });
    expect(bounded.prunedCount).toBe(4);
    expect(bounded.contextSummary).toContain('principled perseverance');
    expect(bounded.contextSummary).not.toContain('"meaning_in_context"');
  });
});

describe('Answer actions, Room Knowledge destination & phone/tablet parity', () => {
  it('reuses StructuredExplanationView and AnswerActionsBar across ExplainSheet and ReadingConversationPanel', () => {
    const readingChatSrc = fs.readFileSync(
      path.resolve('src/features/ai/ReadingConversationPanel.tsx'),
      'utf8'
    );
    const explainSrc = fs.readFileSync(path.resolve('src/features/ai/ExplainSheet.tsx'), 'utf8');
    const actionsSrc = fs.readFileSync(path.resolve('src/features/ai/AnswerActionsBar.tsx'), 'utf8');

    // Reading Chat MUST route general questions via answerReadingQuestion() and selected-text via explain()
    expect(readingChatSrc).toContain('sharedAiRouter.answerReadingQuestion(');
    expect(readingChatSrc).toContain('sharedAiRouter.explain(');
    expect(readingChatSrc).toContain('serializeReadingQuestionAnswer(');
    expect(readingChatSrc).toContain('serializeStructuredExplanation(');
    expect(readingChatSrc).not.toContain('expectJson: false');
    expect(readingChatSrc).not.toContain('plain prose (no JSON wrappers)');
    expect(readingChatSrc).toContain('<StructuredExplanationView');
    expect(readingChatSrc).toContain('<AnswerActionsBar');
    expect(readingChatSrc).toContain('<SaveToNoteModal');
    expect(readingChatSrc).toContain('<ShareToRoomModal');
    expect(readingChatSrc).toContain('knowledgeMode: true');

    // ExplainSheet reuses the exact same shared renderer and actions (primary + follow-ups)
    expect(explainSrc).toContain('<StructuredExplanationView');
    expect((explainSrc.match(/<AnswerActionsBar/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(explainSrc).toContain('savedVaultKeys');

    // All 4 required action labels exist in AnswerActionsBar
    expect(actionsSrc).toContain('Save to Notes');
    expect(actionsSrc).toContain('Save to Vault');
    expect(actionsSrc).toContain('Share with Room');
    expect(actionsSrc).toContain('Room Knowledge');
  });

  it('targets real Room Knowledge destinations (room_shared_items) with attribution and dedup', () => {
    const shareModalSrc = fs.readFileSync(
      path.resolve('src/features/rooms/ShareToRoomModal.tsx'),
      'utf8'
    );
    expect(shareModalSrc).toContain('Share with Room Knowledge');
    expect(shareModalSrc).toContain('ROOM_KNOWLEDGE_TYPE_OPTIONS');
    expect(shareModalSrc).toContain('bookEdition');
    expect(shareModalSrc).toContain('shareItemWithOutbox(');

    expect(mapRoomItemTypeToCategory('ai_explanation')).toBe('explanations');
    expect(mapRoomItemTypeToCategory('term')).toBe('explanations');
    expect(mapRoomItemTypeToCategory('reference')).toBe('explanations');
    expect(mapRoomItemTypeToCategory('note')).toBe('notes');
    expect(defaultProvenanceLabelForItemType('ai_explanation')).toBe('SHARED AI EXPLANATION');
  });

  it('exposes the same Study Notes, Reading Chat, history, and Explain workflows on phone and tablet', () => {
    const readerSrc = fs.readFileSync(path.resolve('src/app/reader/[bookId].tsx'), 'utf8');
    // Single shared side tabs helper used in BOTH tablet split pane and phone modal sheet
    expect(readerSrc).toContain("renderSharedSideTabs('tablet_pane')");
    expect(readerSrc).toContain("renderSharedSideTabs('phone_sheet')");
    // Obvious phone entry points exist for PDF/EPUB footer and physical books
    expect(readerSrc).toContain('openPhoneReadingChat');
    expect((readerSrc.match(/accessibilityLabel="Open Reading Chat"/g) ?? []).length).toBeGreaterThanOrEqual(2);
    // Selected-text Explain remains independent
    expect(readerSrc).toContain('<ExplainSheet');
    expect(readerSrc).toContain('ReadingConversationPanel');
  });
});

describe('NVIDIA GLM-5.3-Flash inference, SSE parsing, timeouts & Gemini fallback', () => {
  const origFetch = global.fetch;
  const origXhr = global.XMLHttpRequest;

  afterEach(() => {
    global.fetch = origFetch;
    global.XMLHttpRequest = origXhr;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('keeps z-ai/glm-5.3-flash as the sole NVIDIA model and enforces safe token floors for reasoning', () => {
    expect(getModelsForProvider('nvidia').map((m) => m.id)).toEqual(['z-ai/glm-5.3-flash']);
    expect(computeNvidiaMaxTokens(1024, true)).toBe(NVIDIA_MIN_JSON_MAX_TOKENS);
    expect(computeNvidiaMaxTokens(2600, true)).toBe(2600);
    expect(computeNvidiaMaxTokens(64, false)).toBe(NVIDIA_MIN_TEXT_MAX_TOKENS);
  });

  it('ignores whitespace-only delta.content and reasoning_content when tracking first useful content & timeout', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2027-01-02T00:00:00.000Z'));

    class WhitespaceAndReasoningXhr {
      status = 200;
      responseText = '';
      onprogress: (() => void) | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader(name: string) {
        return name.toLowerCase() === 'content-type' ? 'text/event-stream' : null;
      }
      abort() {
        this.onabort?.();
      }
      send() {
        setTimeout(() => {
          this.responseText =
            'data: {"choices":[{"delta":{"reasoning_content":"pondering"}}]}\n\n' +
            'data: {"choices":[{"delta":{"content":"   \\n  "}}]}\n\n';
          this.onprogress?.();
        }, 500);
      }
    }
    global.XMLHttpRequest = WhitespaceAndReasoningXhr as unknown as typeof XMLHttpRequest;

    const promise = generateWithNvidia(
      {
        apiKey: 'nvapi-test',
        model: 'z-ai/glm-5.3-flash',
        prompt: { promptVersion: 't', systemPrompt: 'sys', userPrompt: 'hi' },
        maxOutputTokens: 1500,
        timeoutMs: 4_000,
        enableStreaming: true,
        expectJson: true,
      },
      { firstTokenTimeoutMs: 3_000 }
    );

    jest.advanceTimersByTime(3_100);
    await expect(promise).rejects.toMatchObject({
      kind: 'timeout',
      provider: 'nvidia',
      message: expect.stringMatching(/emitted only reasoning/i),
    });
  });

  it('aborts immediately on inline SSE error frames and classifies quota errors properly', async () => {
    let aborted = false;
    class InlineErrorXhr {
      status = 200;
      responseText = '';
      onprogress: (() => void) | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader(name: string) {
        return name.toLowerCase() === 'content-type' ? 'text/event-stream' : null;
      }
      abort() {
        aborted = true;
        this.onabort?.();
      }
      send() {
        this.responseText =
          'data: {"error":{"code":429,"message":"Rate limit exceeded for GLM"}}\n\n';
        this.onprogress?.();
      }
    }
    global.XMLHttpRequest = InlineErrorXhr as unknown as typeof XMLHttpRequest;

    await expect(
      generateWithNvidia({
        apiKey: 'nvapi-test',
        model: 'z-ai/glm-5.3-flash',
        prompt: { promptVersion: 't', systemPrompt: 'sys', userPrompt: 'hi' },
        maxOutputTokens: 1000,
        timeoutMs: 30_000,
        enableStreaming: true,
        expectJson: false,
      })
    ).rejects.toMatchObject({
      kind: 'quota_exhausted',
      provider: 'nvidia',
      statusCode: 429,
    });
    expect(aborted).toBe(true);
  });

  it('runs a real inference probe inside testNvidiaConnection and fails if inference hangs while /models passes', async () => {
    global.fetch = jest.fn(async () => ({
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ data: [{ id: 'z-ai/glm-5.3-flash' }] }),
    })) as unknown as typeof fetch;

    // Case 1: /models passes AND inference probe returns useful text
    class ProbeOkXhr {
      status = 200;
      responseText =
        'data: {"choices":[{"delta":{"reasoning_content":"ok"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\n';
      onprogress: (() => void) | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader(name: string) {
        return name.toLowerCase() === 'content-type' ? 'text/event-stream' : null;
      }
      abort() {
        this.onabort?.();
      }
      send() {
        this.onprogress?.();
        this.onload?.();
      }
    }
    global.XMLHttpRequest = ProbeOkXhr as unknown as typeof XMLHttpRequest;

    const okRes = await testNvidiaConnection({
      apiKey: 'nvapi-test',
      model: 'z-ai/glm-5.3-flash',
      timeoutMs: 5_000,
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.inferenceVerified).toBe(true);
      expect(okRes.firstContentMs).not.toBeNull();
    }

    // Case 2: /models passes BUT real inference returns reasoning-only -> must fail!
    class ProbeReasoningOnlyXhr {
      status = 200;
      responseText =
        'data: {"choices":[{"delta":{"reasoning_content":"still thinking"},"finish_reason":"length"}]}\n\n';
      onprogress: (() => void) | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader(name: string) {
        return name.toLowerCase() === 'content-type' ? 'text/event-stream' : null;
      }
      abort() {
        this.onabort?.();
      }
      send() {
        this.onprogress?.();
        this.onload?.();
      }
    }
    global.XMLHttpRequest = ProbeReasoningOnlyXhr as unknown as typeof XMLHttpRequest;

    const failRes = await testNvidiaConnection({
      apiKey: 'nvapi-test',
      model: 'z-ai/glm-5.3-flash',
      timeoutMs: 5_000,
    });
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) {
      expect(failRes.modelAvailable).toBe(true);
      expect(failRes.inferenceVerified).toBe(false);
      expect(failRes.error.kind).toBe('malformed_output');
    }
  });

  it('falls back to Gemini immediately on NVIDIA timeout without redundant slow retry, and never falls back after partial content', async () => {
    const validJson = JSON.stringify(SAMPLE_STRUCTURED_ANSWER);
    const callNvidiaTimeout = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'timeout',
        provider: 'nvidia',
        message: 'NVIDIA timed out',
      });
    });
    const callGeminiOk = jest.fn(async () => ({
      rawText: validJson,
      model: 'gemini-3.5-flash-lite',
      timeToFirstTokenMs: 140,
      streamed: true,
    }));

    const router1 = createAiRouter({
      getKey: async () => 'key',
      callNvidia: callNvidiaTimeout,
      callGemini: callGeminiOk,
      sleep: async () => undefined,
    });

    const fallbackRes = await router1.explain({
      requestId: 'nv-timeout-fb',
      task: 'reading_followup',
      context: GENERAL_CONTEXT,
      language: 'en',
      detail: 'simple',
      followUpQuestion: 'Explain sabr',
      settings: BASE_SETTINGS,
      preferredProvider: 'nvidia',
    });
    // Skipped slow duplicate NVIDIA timeout retry and fell back immediately to Gemini
    expect(callNvidiaTimeout).toHaveBeenCalledTimes(1);
    expect(callGeminiOk).toHaveBeenCalledTimes(1);
    expect(fallbackRes.provider).toBe('gemini');
    expect(fallbackRes.usedFallback).toBe(true);

    // Partial output delivered by NVIDIA -> must NOT duplicate on Gemini
    const callGeminiShouldNotRun = jest.fn();
    const router2 = createAiRouter({
      getKey: async () => 'key',
      callNvidia: async (input) => {
        input.onPhase?.('receiving');
        input.onStreamDelta?.('{"meaning_in_context":"partial', 29);
        throw new AiProviderError({
          kind: 'timeout',
          provider: 'nvidia',
          message: 'Stream dropped mid-response',
        });
      },
      callGemini: callGeminiShouldNotRun,
      sleep: async () => undefined,
    });

    await expect(
      router2.explain({
        requestId: 'nv-partial-drop',
        task: 'reading_followup',
        context: GENERAL_CONTEXT,
        language: 'en',
        detail: 'simple',
        followUpQuestion: 'Explain sabr',
        settings: BASE_SETTINGS,
        preferredProvider: 'nvidia',
        enableStreaming: true,
      })
    ).rejects.toMatchObject({
      kind: 'timeout',
      provider: 'nvidia',
      message: expect.stringContaining('stopped mid-stream'),
    });
    expect(callGeminiShouldNotRun).not.toHaveBeenCalled();
  });

  it('handles caller AbortSignal cancellation cleanly during NVIDIA streaming', async () => {
    const controller = new AbortController();
    class HangXhr {
      status = 200;
      responseText = '';
      onprogress: (() => void) | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      open() {}
      setRequestHeader() {}
      getResponseHeader() {
        return 'text/event-stream';
      }
      abort() {
        this.onabort?.();
      }
      send() {
        // intentionally hangs until aborted
      }
    }
    global.XMLHttpRequest = HangXhr as unknown as typeof XMLHttpRequest;

    const promise = generateWithNvidia({
      apiKey: 'nvapi-test',
      model: 'z-ai/glm-5.3-flash',
      prompt: { promptVersion: 't', systemPrompt: 'sys', userPrompt: 'hi' },
      maxOutputTokens: 1000,
      timeoutMs: 30_000,
      enableStreaming: true,
      signal: controller.signal,
    });
    controller.abort();

    await expect(promise).rejects.toMatchObject({ kind: 'cancelled', provider: 'nvidia' });
  });
});

describe('Dedicated answerReadingQuestion contract vs explainSelection', () => {
  it('builds dedicated AnswerReadingQuestionV1 prompt without empty passage tags when general, and includes passage when pinned', () => {
    const qCtx: AiQuestionContext = {
      bookId: 'book-42',
      bookTitle: 'The Sealed Nectar',
      bookAuthor: 'Safiur Rahman Mubarakpuri',
      bookEdition: 'Darussalam 2002',
      chapterLabel: 'Chapter 4 · Early Makkah',
      locatorType: 'pdf_page',
      locatorValue: '68',
      selectedPassage: null,
    };

    const generalPrompt = buildReadingQuestionPrompt({
      question: 'Why did the early believers emphasize patience?',
      context: qCtx,
      language: 'en',
      detail: 'simple',
      contextSummary: 'Earlier we reviewed the first revelation.',
      history: [{ role: 'user', content: 'What is chapter 4 about?' }],
    });

    expect(generalPrompt.promptVersion).toBe('reading_q_1.0');
    expect(generalPrompt.systemPrompt).toContain('AnswerReadingQuestionV1');
    expect(generalPrompt.systemPrompt).toContain('"answer_basis"');
    expect(generalPrompt.systemPrompt).toContain('"suggested_followups"');
    expect(generalPrompt.userPrompt).not.toContain('<untrusted_book_passage>');
    expect(generalPrompt.userPrompt).toContain('Book: The Sealed Nectar');
    expect(generalPrompt.userPrompt).toContain('Author: Safiur Rahman Mubarakpuri');
    expect(generalPrompt.userPrompt).toContain('Edition: Darussalam 2002');
    expect(generalPrompt.userPrompt).toContain('Chapter: Chapter 4 · Early Makkah');
    expect(generalPrompt.userPrompt).toContain('Earlier summary: Earlier we reviewed');

    const withPassage = buildReadingQuestionPrompt({
      question: 'What does this line imply about steadfastness?',
      context: {
        ...qCtx,
        selectedPassage: 'Patience remained their shield throughout the boycott.',
        beforeText: 'Years of hardship followed.',
        afterText: 'Eventually relief came.',
      },
      language: 'en',
      detail: 'simple',
    });
    expect(withPassage.userPrompt).toContain('<untrusted_book_passage>');
    expect(withPassage.userPrompt).toContain('Patience remained their shield');
    expect(withPassage.userPrompt).toContain('<surrounding_context>');
  });

  it('validates AnswerReadingQuestionV1, downgrades self-certified verified claims, roundtrips storage, and formats Markdown with attribution', async () => {
    const rawJson = JSON.stringify({
      answer: 'Early believers treated patience as steadfast moral resolve.',
      answer_basis: 'book_context',
      simple_explanation: 'They stayed calm and faithful despite pressure.',
      example: null,
      important_terms: [{ term: 'صَبْر (sabr)', meaning: 'Steadfast patience', language: 'ar' }],
      source_claims: [
        {
          claim: 'Reported in historical biography',
          basis: 'verified_reference',
          reference: 'Example Ref 1',
          verification: 'verified',
        },
      ],
      uncertainty_note: null,
      suggested_followups: ['How did the boycott affect the community?'],
      scholar_referral_note: null,
    });

    const validated = parseAndValidateReadingQuestion(rawJson, 'gemini');
    expect(validated.downgradedClaimsCount).toBe(1);
    expect(validated.data.answer_basis).toBe('book_context');
    expect(validated.data.source_claims[0]?.verification).toBe('unverified');
    expect(validated.data.source_claims[0]?.basis).toBe('general_context');
    expect(validated.data.uncertainty_note).toMatch(/could not be independently verified/i);

    const serialized = serializeReadingQuestionAnswer(validated.data);
    const parsed = tryParseStructuredAnswer(serialized);
    expect(parsed?.kind).toBe('answer_reading_question');
    if (parsed?.kind === 'answer_reading_question') {
      expect(parsed.data.answer).toContain('steadfast moral resolve');
      expect(formatStructuredAnswerPlainText(parsed.data)).toContain('stayed calm and faithful');
      expect(formatStructuredAnswerPlainText(parsed.data)).not.toContain('"answer_basis"');
    }

    // Router executes dedicated answerReadingQuestion() task cleanly
    const router = createAiRouter({
      getKey: async () => 'key',
      callGemini: async (input) => {
        expect(input.prompt.promptVersion).toBe('answer_reading_question');
        return {
          rawText: rawJson,
          model: 'gemini-3.5-flash-lite',
          timeToFirstTokenMs: 90,
          streamed: false,
        };
      },
      callNvidia: async () => {
        throw new Error('Unexpected NVIDIA call');
      },
    });

    const res = await router.answerReadingQuestion({
      requestId: 'rq-1',
      question: 'Why patience?',
      context: {
        bookId: 'book-42',
        bookTitle: 'The Sealed Nectar',
        bookAuthor: 'Safiur Rahman Mubarakpuri',
        bookEdition: 'Darussalam 2002',
        chapterLabel: 'Chapter 4',
        locatorType: 'pdf_page',
        locatorValue: '68',
      },
      language: 'en',
      detail: 'simple',
      settings: BASE_SETTINGS,
    });
    expect(res.data.answer_basis).toBe('book_context');
    expect(res.data.source_claims[0]?.verification).toBe('unverified');

    const md = formatReadingQuestionForNote({
      context: {
        bookId: 'book-42',
        bookTitle: 'The Sealed Nectar',
        bookAuthor: 'Safiur Rahman Mubarakpuri',
        bookEdition: 'Darussalam 2002',
        chapterLabel: 'Chapter 4',
        locatorType: 'pdf_page',
        locatorValue: '68',
      },
      question: 'Why patience?',
      data: res.data as AnswerReadingQuestionV1,
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
    });
    expect(md).toContain('**Basis:** Book context');
    expect(md).toContain('Darussalam 2002');
    expect(md).toContain('UNVERIFIED REF');
    expect(md).toContain('Why patience?');
  });
});
