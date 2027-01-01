import fs from 'node:fs';
import path from 'node:path';

import {
  buildBoundedConversationContext,
  buildCompactSourceExcerpt,
  generateConversationTitle,
  MAX_CONTEXT_SUMMARY_CHARS,
  MAX_SOURCE_EXCERPT_CHARS,
  shouldPersistConversationAutomatically,
  shouldReuseConversationOnPageChange,
} from '@/features/ai/conversationEngine';
import {
  addAiMessage,
  createAiConversation,
  deleteAiConversation,
  getActiveBookConversation,
  listAiMessages,
  listBookConversations,
  renameAiConversation,
} from '@/data/sqlite/aiRepositories';
import { PROVIDER_SETUP_GUIDES } from '@/features/ai/AiSettingsSection';
import {
  classifyMicPermissionResponse,
  describeRecordingFailure,
  ensureForegroundMicPermission,
} from '@/features/voice/micPermission';
import { buildTranscriptionSystemPrompt, translateTextWithGemini } from '@/features/voice/voiceAiService';
import * as sharedRouter from '@/features/ai/sharedRouter';

const mockGetRecordingPermissions = jest.fn();
const mockRequestRecordingPermissions = jest.fn();

jest.mock('lucide-react-native', () => ({
  ChevronDown: () => null,
  ChevronUp: () => null,
  ExternalLink: () => null,
}));

jest.mock('expo-audio', () => ({
  getRecordingPermissionsAsync: () => mockGetRecordingPermissions(),
  requestRecordingPermissionsAsync: () => mockRequestRecordingPermissions(),
}));

const mockDbRows = {
  conversations: [] as Record<string, unknown>[],
  messages: [] as Record<string, unknown>[],
};

jest.mock('@/data/sqlite/database', () => ({
  GUEST_USER_ID: 'local-guest',
  getDatabase: async () => ({
    runAsync: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT INTO ai_conversations')) {
        mockDbRows.conversations.push({
          id: params[0],
          owner_id: params[1],
          book_id: params[2],
          mode: params[3],
          title: params[4],
          context_summary: params[5],
          last_page_label: params[6],
          last_locator_value: params[7],
          created_at: params[8],
          updated_at: params[9],
        });
      } else if (sql.includes('INSERT INTO ai_messages')) {
        mockDbRows.messages.push({
          id: params[0],
          conversation_id: params[1],
          owner_id: params[2],
          role: params[3],
          content: params[4],
          provider: params[5],
          model: params[6],
          task_type: params[7],
          page_label: params[8],
          locator_value: params[9],
          source_excerpt: params[10],
          created_at: params[11],
        });
      } else if (sql.includes('UPDATE ai_conversations SET title =')) {
        const c = mockDbRows.conversations.find((r) => r.id === params[2]);
        if (c) {
          c.title = params[0];
          c.updated_at = params[1];
        }
      } else if (sql.includes('DELETE FROM ai_messages WHERE conversation_id =')) {
        mockDbRows.messages = mockDbRows.messages.filter((m) => m.conversation_id !== params[0]);
      } else if (sql.includes('DELETE FROM ai_conversations WHERE id =')) {
        mockDbRows.conversations = mockDbRows.conversations.filter((c) => c.id !== params[0]);
      } else if (sql.includes('UPDATE ai_conversations') && sql.includes('last_page_label')) {
        const c = mockDbRows.conversations.find((r) => r.id === params[3]);
        if (c) {
          c.updated_at = params[0];
          if (params[1] != null) c.last_page_label = params[1];
          if (params[2] != null) c.last_locator_value = params[2];
        }
      }
      return { changes: 1, lastInsertRowId: 1 };
    },
    getFirstAsync: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM ai_conversations')) {
        return (
          mockDbRows.conversations
            .filter((c) => c.owner_id === params[0] && c.book_id === params[1] && c.mode === 'ocr_persistent')
            .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] ?? null
        );
      }
      return null;
    },
    getAllAsync: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM ai_conversations')) {
        return mockDbRows.conversations.filter((c) =>
          params.length >= 2 ? c.owner_id === params[0] && c.book_id === params[1] : c.owner_id === params[0]
        );
      }
      if (sql.includes('FROM ai_messages')) {
        return mockDbRows.messages.filter((m) => m.conversation_id === params[0]);
      }
      return [];
    },
    withTransactionAsync: async (fn: () => Promise<void>) => fn(),
  }),
}));

describe('Section 1 — Shared Reading Conversations & OCR History', () => {
  beforeEach(() => {
    mockDbRows.conversations = [];
    mockDbRows.messages = [];
  });

  it('keeps both selected-text and OCR chats temporary by default until explicit opt-in', () => {
    expect(shouldPersistConversationAutomatically('temporary_selection', false)).toBe(false);
    expect(shouldPersistConversationAutomatically('temporary_selection', true)).toBe(false);
    expect(shouldPersistConversationAutomatically('ocr_persistent', false)).toBe(false);
    expect(shouldPersistConversationAutomatically('ocr_persistent', true)).toBe(true);

    expect(
      shouldReuseConversationOnPageChange({
        mode: 'ocr_persistent',
        activeConversationBookId: 'book-1',
        currentBookId: 'book-1',
      })
    ).toBe(true);
    expect(
      shouldReuseConversationOnPageChange({
        mode: 'ocr_persistent',
        activeConversationBookId: 'book-1',
        currentBookId: 'book-2',
      })
    ).toBe(false);

    const explainSrc = fs.readFileSync(path.resolve('src/features/ai/ExplainSheet.tsx'), 'utf8');
    expect(explainSrc).not.toContain('createAiConversation(');
    expect(explainSrc).not.toContain('addAiMessage(');

    const panelSrc = fs.readFileSync(
      path.resolve('src/features/ai/ReadingConversationPanel.tsx'),
      'utf8'
    );
    expect(panelSrc).toContain('useState(false)');
    expect(panelSrc).toContain('handleEnableAndSaveHistory');
    expect(panelSrc).toContain('Save Chat');
    expect(panelSrc).toContain('setActivePageCtx(null)');
  });

  it('caps source excerpts, generates content-based titles, and summarises long chats', () => {
    const hugeOcr = 'Arabic page text '.repeat(80);
    const excerpt = buildCompactSourceExcerpt(hugeOcr);
    expect(excerpt).not.toBeNull();
    expect(excerpt!.length).toBeLessThanOrEqual(MAX_SOURCE_EXCERPT_CHARS);

    expect(
      generateConversationTitle({
        bookTitle: 'The Sealed Nectar',
        pageLabel: 'Page 14',
        firstPrompt: 'Explain the significance of the Treaty of Hudaybiyyah',
      })
    ).toBe('the significance of the Treaty of Hudaybiyyah');

    const manyMessages = Array.from({ length: 12 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `Turn ${i + 1}: important scholarly note ${'detail '.repeat(25)}`,
      pageLabel: `Page ${Math.floor(i / 2) + 1}`,
    }));
    const bounded = buildBoundedConversationContext({
      messages: manyMessages,
      maxVerbatimTurns: 4,
    });
    expect(bounded.recentTurns).toHaveLength(4);
    expect(bounded.prunedCount).toBe(8);
    expect(bounded.contextSummary.length).toBeGreaterThan(0);
    expect(bounded.contextSummary.length).toBeLessThanOrEqual(MAX_CONTEXT_SUMMARY_CHARS);
    expect(bounded.contextSummary).toContain('[Page 1]');
  });

  it('persists per-message page locators, supports rename, resume, and delete', async () => {
    const conv = await createAiConversation({
      bookId: 'book-1',
      mode: 'ocr_persistent',
      title: 'Initial OCR Chat',
      lastPageLabel: 'Page 5',
      lastLocatorValue: '5',
    });

    await addAiMessage({
      conversationId: conv.id,
      role: 'user',
      content: 'Explain page 5',
      taskType: 'reading_followup',
      pageLabel: 'Page 5',
      locatorValue: '5',
      sourceExcerpt: 'First page text '.repeat(40),
    });
    await addAiMessage({
      conversationId: conv.id,
      role: 'user',
      content: 'Now explain page 12',
      taskType: 'reading_followup',
      pageLabel: 'Page 12',
      locatorValue: '12',
      sourceExcerpt: 'Second page text',
    });

    const active = await getActiveBookConversation('book-1');
    expect(active?.id).toBe(conv.id);
    const msgs = await listAiMessages(conv.id);
    expect(msgs.map((m) => m.pageLabel)).toEqual(['Page 5', 'Page 12']);
    expect(msgs[0]!.sourceExcerpt!.length).toBeLessThanOrEqual(MAX_SOURCE_EXCERPT_CHARS);

    await renameAiConversation(conv.id, 'Treaty Study Notes');
    const renamed = await listBookConversations('book-1');
    expect(renamed[0]?.title).toBe('Treaty Study Notes');

    await deleteAiConversation(conv.id);
    expect(await listBookConversations('book-1')).toHaveLength(0);
    expect(await listAiMessages(conv.id)).toHaveLength(0);
  });
});

describe('Section 2 — Voice Notes & Multilingual Transcription/Translation', () => {
  it('supports Arabic transcription prompt and explicit English/Urdu/Arabic translation', async () => {
    const arPrompt = buildTranscriptionSystemPrompt('ar', 'urdu_script');
    expect(arPrompt).toContain('Arabic script');
    expect(arPrompt).toContain('diacritics');

    const spy = jest.spyOn(sharedRouter, 'runRoutedAiTask').mockResolvedValueOnce({
      rawText: JSON.stringify({
        translated_text: 'الصبر مفتاح الفرج',
        preserved_terms: ['sabr'],
        ambiguity_note: null,
      }),
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      usedFallback: false,
      fallbackReason: null,
      latencyMs: 120,
      timeToFirstTokenMs: 100,
      streamed: false,
    });

    const res = await translateTextWithGemini({
      sourceText: 'Patience is the key to relief.',
      direction: 'to_ar',
    });
    expect(res.direction).toBe('to_ar');
    expect(res.translatedText).toBe('الصبر مفتاح الفرج');
    expect(spy.mock.calls[0]?.[0].systemPrompt).toContain('Arabic');
    spy.mockRestore();
  });

  it('exposes Voice Notes labels, independent Save/Vault/Room actions, and optional Ask AI', () => {
    const src = fs.readFileSync(path.resolve('src/features/voice/VoiceComposer.tsx'), 'utf8');
    expect(src).toContain('Voice Notes &amp; Transcription');
    expect(src).not.toContain('Voice Question');
    expect(src).not.toContain('type your question instead');
    expect(src).toContain('Translate → English');
    expect(src).toContain('Translate → Urdu');
    expect(src).toContain('Translate → Arabic');
    expect(src).toContain('Save to Notes');
    expect(src).toContain('Save to Vault');
    expect(src).toContain('Share with Room');
  });
});

describe('Section 3 — Android RECORD_AUDIO Permission & Runtime Handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('classifies granted, denied, and permanently denied states and never re-prompts after permanent denial', async () => {
    expect(classifyMicPermissionResponse({ granted: true, status: 'granted' }).state).toBe('granted');
    expect(classifyMicPermissionResponse({ granted: false, status: 'denied', canAskAgain: true }).state).toBe('denied');
    expect(classifyMicPermissionResponse({ granted: false, status: 'denied', canAskAgain: false }).state).toBe('permanently_denied');

    mockGetRecordingPermissions.mockResolvedValueOnce({ granted: false, status: 'denied', canAskAgain: false });
    const perm = await ensureForegroundMicPermission();
    expect(perm.state).toBe('permanently_denied');
    expect(mockRequestRecordingPermissions).not.toHaveBeenCalled();

    mockGetRecordingPermissions.mockResolvedValueOnce({ granted: false, status: 'undetermined', canAskAgain: true });
    mockRequestRecordingPermissions.mockResolvedValueOnce({ granted: true, status: 'granted', canAskAgain: true });
    const granted = await ensureForegroundMicPermission();
    expect(granted.state).toBe('granted');
    expect(mockRequestRecordingPermissions).toHaveBeenCalledTimes(1);

    expect(describeRecordingFailure(new Error('AudioRecord disabled by privacy toggle'))).toMatch(
      /privacy toggle/i
    );
  });

  it('declares android.permission.RECORD_AUDIO without background mic and without image-picker blocking it', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const withAudio = require('../node_modules/expo-audio/plugin/build/withAudio').default;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const withImagePicker = require('../node_modules/expo-image-picker/plugin/build/withImagePicker').default;

    const appConfigSrc = fs.readFileSync(path.resolve('app.config.ts'), 'utf8');
    // Confirm root-cause regression cannot sneak back in
    expect(appConfigSrc).not.toMatch(/microphonePermission:\s*false/);
    expect(appConfigSrc).toContain('enableBackgroundRecording: false');

    let cfg: Record<string, unknown> = {
      name: 'اقرأ',
      slug: 'iqra',
      android: { package: 'com.iqra.app' },
    };
    cfg = withAudio(cfg, {
      microphonePermission: 'Allow اقرأ to record foreground voice notes for transcription.',
      enableBackgroundRecording: false,
    });
    cfg = withImagePicker(cfg, {
      photosPermission: 'Photos',
      cameraPermission: 'Camera',
    });

    const android = cfg.android as { permissions?: string[]; blockedPermissions?: string[] };
    expect(android.permissions).toContain('android.permission.RECORD_AUDIO');
    expect(android.permissions).not.toContain('android.permission.FOREGROUND_SERVICE_MICROPHONE');
    expect(android.blockedPermissions ?? []).not.toContain('android.permission.RECORD_AUDIO');
  });
});

describe('Section 4 — Gemini & NVIDIA API-Key Setup Guides', () => {
  it('provides verified official key creation URLs and accurate GLM-5.3-Flash model guidance', () => {
    expect(PROVIDER_SETUP_GUIDES.gemini.url).toBe('https://aistudio.google.com/app/apikey');
    expect(PROVIDER_SETUP_GUIDES.gemini.buttonLabel).toBe('Get Gemini API Key');
    expect(PROVIDER_SETUP_GUIDES.nvidia.url).toBe('https://build.nvidia.com/settings/api-keys');
    expect(PROVIDER_SETUP_GUIDES.nvidia.buttonLabel).toBe('Get NVIDIA API Key');
    expect(PROVIDER_SETUP_GUIDES.nvidia.modelNote).toContain('z-ai/glm-5.3-flash');
  });
});
