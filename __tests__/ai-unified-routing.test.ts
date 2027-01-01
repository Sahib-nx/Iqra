import { createAiRouter } from '@/features/ai/router';
import { getModelsForProvider, modelSupportsModality } from '@/features/ai/modelRegistry';
import { AiProviderError, type AiProviderId, type AiUserSettings } from '@/features/ai/types';
import { translateTextWithGemini, improvePunctuationWithGemini, transcribeAudioWithGemini } from '@/features/voice/voiceAiService';
import { organizeNoteWithGemini } from '@/features/voice/noteOrganizer';
import { generateSessionRecapWithGemini } from '@/features/rooms/recapAiService';
import { searchKnowledgeNaturalLanguage } from '@/features/knowledge/knowledgeSearchService';
import { generateFlashcardsWithGemini, generateWhatWeLearnedWithGemini } from '@/features/knowledge/knowledgeAiService';
import { sharedAiRouter } from '@/features/ai/sharedRouter';
import { aiKeyStore } from '@/services/aiKeyStore';
import * as aiRepos from '@/data/sqlite/aiRepositories';
import type { KnowledgeItemRecord } from '@/features/knowledge/types';
import type { ReadingRoom } from '@/features/rooms/types';

const FULL_SETTINGS: AiUserSettings = {
  geminiEnabled: true,
  nvidiaEnabled: true,
  allowFallbackOnInvalidKey: false,
  geminiModel: 'gemini-3.5-flash-lite',
  nvidiaModel: 'z-ai/glm-5.3-flash',
  defaultLanguage: 'en',
};

const TEXT_ONLY_NVIDIA_SETTINGS: AiUserSettings = {
  ...FULL_SETTINGS,
  nvidiaModel: 'nvidia/nemotron-3.5-bolt-e4b',
};

const SAMPLE_ROOM: ReadingRoom = {
  id: 'room-1',
  name: 'Evening Circle',
  description: '',
  ownerId: 'u1',
  bookTitle: 'Riyad as-Salihin',
  bookAuthor: 'Imam al-Nawawi',
  bookEdition: null,
  bookFormat: 'pdf',
  bookLanguage: 'en',
  bookTotalPages: 300,
  bookFingerprint: null,
  sharedLocatorType: 'pdf_page',
  sharedLocatorValue: '12',
  sharedChapterLabel: 'Chapter 1',
  sharedProgressPercent: 4,
  locationVersion: 1,
  createdAt: '2026-12-30T00:00:00Z',
  updatedAt: '2026-12-30T00:00:00Z',
};

const SAMPLE_VAULT_ITEM: KnowledgeItemRecord = {
  id: 'v-1',
  ownerId: 'local-guest',
  sourceType: 'note',
  sourceId: null,
  bookId: 'b-1',
  bookTitle: 'Riyad as-Salihin',
  chapterLabel: 'Chapter 1',
  locatorType: 'pdf_page',
  locatorValue: '12',
  roomId: null,
  roomName: null,
  title: 'On Sincerity',
  body: 'Sincerity means seeking Allah alone.',
  topicTags: ['sincerity'],
  language: 'en',
  provenanceLabel: 'PERSONAL NOTE',
  searchableText: 'on sincerity seeking allah alone',
  visibility: 'private',
  createdAt: '2026-12-30T00:00:00Z',
  updatedAt: '2026-12-30T00:00:00Z',
  syncedAt: null,
};

describe('Unified AI Router — Spec §§7.1–7.5 failover, capabilities & streaming', () => {
  it('enforces explicit model modality capabilities (audio/vision never routed to incompatible models)', () => {
    expect(modelSupportsModality('gemini-3.5-flash-lite', 'text', 'gemini')).toBe(true);
    expect(modelSupportsModality('gemini-3.5-flash-lite', 'vision', 'gemini')).toBe(true);
    expect(modelSupportsModality('gemini-3.5-flash-lite', 'audio', 'gemini')).toBe(true);

    expect(getModelsForProvider('nvidia').map((m) => m.id)).toEqual(['z-ai/glm-5.3-flash']);
    expect(modelSupportsModality('z-ai/glm-5.3-flash', 'text', 'nvidia')).toBe(true);
    expect(modelSupportsModality('z-ai/glm-5.3-flash', 'vision', 'nvidia')).toBe(true);
    expect(modelSupportsModality('z-ai/glm-5.3-flash', 'audio', 'nvidia')).toBe(false);

    // Removed legacy Nemotron models are no longer in the registry and default false for vision/audio
    expect(modelSupportsModality('nvidia/nemotron-3.5-bolt-e4b', 'vision', 'nvidia')).toBe(false);
    expect(modelSupportsModality('nvidia/nemotron-3.5-bolt-e4b', 'audio', 'nvidia')).toBe(false);

    // Unknown models default to false for vision/audio
    expect(modelSupportsModality('unknown-model-xyz', 'audio')).toBe(false);
    expect(modelSupportsModality('unknown-model-xyz', 'vision')).toBe(false);
    expect(modelSupportsModality('unknown-model-xyz', 'text')).toBe(true);
  });

  it('never routes audio transcription or vision OCR (with text-only fallback) to incompatible NVIDIA models', async () => {
    const callGemini = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'quota_exhausted',
        provider: 'gemini',
        statusCode: 429,
        message: 'Gemini quota reached',
      });
    });
    const callNvidia = jest.fn();

    const router = createAiRouter({
      getKey: async (p: AiProviderId) => (p === 'gemini' ? 'AIzaFakeKey1234' : 'nvapi-FakeKey5678'),
      callGemini,
      callNvidia,
    });

    // Audio MUST NOT fall back to glm-5.3-flash
    await expect(
      router.executeTask({
        requestId: 'aud-1',
        taskName: 'voice_transcribe',
        modality: 'audio',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        inlineMedia: { mimeType: 'audio/m4a', data: 'AAAA' },
        maxOutputTokens: 1200,
        settings: FULL_SETTINGS,
      })
    ).rejects.toMatchObject({ kind: 'quota_exhausted' });
    expect(callNvidia).not.toHaveBeenCalled();

    // Vision MUST NOT fall back to text-only nemotron-3.5-bolt-e4b
    router.clearCooldowns();
    await expect(
      router.executeTask({
        requestId: 'vis-1',
        taskName: 'ocr_extract',
        modality: 'vision',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        inlineMedia: { mimeType: 'image/jpeg', data: 'AAAA' },
        maxOutputTokens: 2000,
        settings: TEXT_ONLY_NVIDIA_SETTINGS,
      })
    ).rejects.toMatchObject({ kind: 'quota_exhausted' });
    expect(callNvidia).not.toHaveBeenCalled();
  });

  it('retries 503, timeout, and network_error exactly once with backoff before falling back', async () => {
    for (const kind of ['server_error', 'timeout', 'network_error'] as const) {
      const sleep = jest.fn(async () => undefined);
      const callGemini = jest.fn(async () => {
        throw new AiProviderError({
          kind,
          provider: 'gemini',
          message: `Gemini ${kind}`,
        });
      });
      const callNvidia = jest.fn(async () => ({
        rawText: '{"ok":true}',
        model: 'z-ai/glm-5.3-flash',
        timeToFirstTokenMs: 120,
        streamed: false,
      }));

      const router = createAiRouter({
        sleep,
        getKey: async (p: AiProviderId) => (p === 'gemini' ? 'AIzaKey123456' : 'nvapi-Key123456'),
        callGemini,
        callNvidia,
      });

      const res = await router.executeTask({
        requestId: `retry-${kind}`,
        taskName: 'note_organize',
        modality: 'text',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        maxOutputTokens: 1000,
        settings: FULL_SETTINGS,
      });

      expect(callGemini).toHaveBeenCalledTimes(2);
      expect(sleep).toHaveBeenCalledTimes(1);
      expect(callNvidia).toHaveBeenCalledTimes(1);
      expect(res.provider).toBe('nvidia');
      expect(res.usedFallback).toBe(true);
    }
  });

  it('never retries or falls back on user cancellation, 400, or 401 (without opt-in)', async () => {
    for (const kind of ['cancelled', 'invalid_request', 'invalid_key'] as const) {
      const sleep = jest.fn(async () => undefined);
      const callGemini = jest.fn(async () => {
        throw new AiProviderError({ kind, provider: 'gemini', message: `err ${kind}` });
      });
      const callNvidia = jest.fn();

      const router = createAiRouter({
        sleep,
        getKey: async (p: AiProviderId) => (p === 'gemini' ? 'AIzaKey123456' : 'nvapi-Key123456'),
        callGemini,
        callNvidia,
      });

      await expect(
        router.executeTask({
          requestId: `no-fb-${kind}`,
          taskName: 'note_organize',
          modality: 'text',
          systemPrompt: 'sys',
          userPrompt: 'usr',
          maxOutputTokens: 1000,
          settings: FULL_SETTINGS,
        })
      ).rejects.toMatchObject({ kind });

      expect(callGemini).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
      expect(callNvidia).not.toHaveBeenCalled();
    }
  });

  it('reports both providers exhausted clearly without hiding retry guidance, and handles invalid fallback output', async () => {
    const callGemini = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'quota_exhausted',
        provider: 'gemini',
        statusCode: 429,
        message: 'Gemini quota reached',
      });
    });
    const callNvidiaExhausted = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'quota_exhausted',
        provider: 'nvidia',
        statusCode: 429,
        message: 'NVIDIA quota reached',
      });
    });

    const router1 = createAiRouter({
      getKey: async (p: AiProviderId) => (p === 'gemini' ? 'AIzaKey123456' : 'nvapi-Key123456'),
      callGemini,
      callNvidia: callNvidiaExhausted,
    });

    await expect(
      router1.executeTask({
        requestId: 'both-429',
        taskName: 'session_recap',
        modality: 'text',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        maxOutputTokens: 1000,
        settings: FULL_SETTINGS,
      })
    ).rejects.toThrow(/Both Gemini and NVIDIA.*preserved.*Retry/i);

    const callNvidiaMalformed = jest.fn(async () => {
      throw new AiProviderError({
        kind: 'malformed_output',
        provider: 'nvidia',
        message: 'Bad JSON',
      });
    });
    const router2 = createAiRouter({
      getKey: async (p: AiProviderId) => (p === 'gemini' ? 'AIzaKey123456' : 'nvapi-Key123456'),
      callGemini,
      callNvidia: callNvidiaMalformed,
    });

    await expect(
      router2.executeTask({
        requestId: 'fb-malformed',
        taskName: 'flashcards',
        modality: 'text',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        maxOutputTokens: 1000,
        settings: FULL_SETTINGS,
      })
    ).rejects.toThrow(/invalid output.*preserved.*Retry/i);
  });

  it('never launches duplicate requests or retries after streaming chunks start arriving', async () => {
    const sleep = jest.fn(async () => undefined);
    const callGemini = jest.fn(async (input: { onPhase?: (p: 'connecting' | 'receiving' | 'validating') => void }) => {
      input.onPhase?.('connecting');
      input.onPhase?.('receiving');
      throw new AiProviderError({
        kind: 'timeout',
        provider: 'gemini',
        message: 'Slow stream interrupted',
      });
    });
    const callNvidia = jest.fn(async () => ({
      rawText: '{"ok":true}',
      model: 'z-ai/glm-5.3-flash',
      timeToFirstTokenMs: 50,
      streamed: false,
    }));

    const router = createAiRouter({
      sleep,
      getKey: async (p: AiProviderId) => (p === 'gemini' ? 'AIzaKey123456' : 'nvapi-Key123456'),
      callGemini,
      callNvidia,
    });

    await expect(
      router.executeTask({
        requestId: 'stream-1',
        taskName: 'explain_selection',
        modality: 'text',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        maxOutputTokens: 1000,
        enableStreaming: true,
        settings: FULL_SETTINGS,
      })
    ).rejects.toMatchObject({
      kind: 'timeout',
      message: expect.stringContaining('stopped mid-stream'),
    });

    // Must NOT retry Gemini mid-stream OR silently fire a duplicate NVIDIA fallback!
    expect(callGemini).toHaveBeenCalledTimes(1);
    expect(callNvidia).not.toHaveBeenCalled();
    expect(sleep).not.toHaveBeenCalled();
  });

  it('routes every migrated text feature through sharedAiRouter with automatic Gemini 429 -> NVIDIA fallback', async () => {
    const spySettings = jest
      .spyOn(aiRepos, 'getAiUserSettings')
      .mockResolvedValue(FULL_SETTINGS);
    const spyKeys = jest
      .spyOn(aiKeyStore, 'getKey')
      .mockImplementation(async (p) => (p === 'gemini' ? 'AIzaKey123456' : 'nvapi-Key123456'));

    const spyExec = jest
      .spyOn(sharedAiRouter, 'executeTask')
      .mockImplementation(async (req) => {
        const mockOutputs: Record<string, string> = {
          voice_translate: JSON.stringify({
            translated_text: 'Patience is essential.',
            preserved_terms: ['sabr'],
            ambiguity_note: null,
          }),
          voice_punctuation: JSON.stringify({ punctuated: 'What is sabr?' }),
          note_organize: JSON.stringify({ organized_note: '### Sincerity\n- Check intention.' }),
          session_recap: JSON.stringify({
            summary: 'Studied chapter 1.',
            key_takeaways: '- Renew intention.',
            open_questions: '',
            suggested_next_reading_point: 'Page 13',
            warnings: null,
          }),
          vault_nl_search: JSON.stringify({
            matches: [{ id: 'v-1', snippet: 'Sincerity means seeking Allah alone.', reason: 'Exact topic' }],
            summary_note: '1 match',
          }),
          flashcards: JSON.stringify({
            cards: [{ question: 'What is ikhlas?', answer: 'Sincerity.', card_type: 'flashcard' }],
          }),
          what_we_learned: JSON.stringify({
            what_happened: 'Opening hadith read.',
            what_we_learned: '- Intentions matter.',
            nasiha: 'Pause and reflect.',
            practical_actions: '- Check motives.',
            questions_to_investigate: '',
            warnings: null,
          }),
          voice_transcribe: JSON.stringify({ transcript: 'Assalamu alaikum', uncertainty_note: null }),
        };

        return {
          rawText: mockOutputs[req.taskName] ?? '{}',
          provider: req.modality === 'audio' ? 'gemini' : 'nvidia',
          model: req.modality === 'audio' ? 'gemini-3.5-flash-lite' : 'z-ai/glm-5.3-flash',
          usedFallback: req.modality !== 'audio',
          fallbackReason: req.modality !== 'audio' ? 'Gemini quota exhausted' : null,
          latencyMs: 120,
          timeToFirstTokenMs: 120,
          streamed: false,
        };
      });

    try {
      const tr = await translateTextWithGemini({ sourceText: 'صبر ضروری ہے', direction: 'ur_to_en' });
      expect(tr.provider).toBe('nvidia');
      expect(tr.model).toBe('z-ai/glm-5.3-flash');

      const punct = await improvePunctuationWithGemini({
        sourceText: 'what is sabr',
        spokenLanguage: 'en',
        outputScript: 'urdu_script',
      });
      expect(punct).toBe('What is sabr?');

      const org = await organizeNoteWithGemini({ noteBody: 'sincerity check intention' });
      expect(org.model).toBe('nvidia:z-ai/glm-5.3-flash');

      const recap = await generateSessionRecapWithGemini({
        room: SAMPLE_ROOM,
        readingRange: 'Pages 1–12',
        selectedSharedItems: [],
        approvedVoiceTranscript: 'We studied sincerity.',
      });
      expect(recap.model).toBe('nvidia:z-ai/glm-5.3-flash');

      const nl = await searchKnowledgeNaturalLanguage({
        query: 'sincerity',
        accessibleItems: [SAMPLE_VAULT_ITEM],
        currentOwnerId: 'local-guest',
      });
      expect(nl.provider).toBe('nvidia');
      expect(nl.matches).toHaveLength(1);

      const cards = await generateFlashcardsWithGemini({
        sourceText: 'Sincerity means seeking Allah alone.',
        language: 'en',
      });
      expect(cards).toHaveLength(1);

      const wwl = await generateWhatWeLearnedWithGemini({
        sourceText: 'Actions are judged by intentions.',
        language: 'en',
      });
      expect(wwl.model).toBe('nvidia:z-ai/glm-5.3-flash');

      const asr = await transcribeAudioWithGemini({
        audioBase64: 'AAAA',
        mimeType: 'audio/m4a',
        spokenLanguage: 'ur',
        outputScript: 'urdu_script',
      });
      expect(asr.provider).toBe('gemini');
      expect(asr.model).toBe('gemini-3.5-flash-lite');

      expect(spyExec).toHaveBeenCalledTimes(8);
    } finally {
      spySettings.mockRestore();
      spyKeys.mockRestore();
      spyExec.mockRestore();
    }
  });
});
