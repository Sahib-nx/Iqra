import {
  clearAiResponseCache,
  createSqliteExplanationCache,
} from '@/data/sqlite/aiRepositories';
import {
  __resetSupabaseClientForTests,
  registerAuthCacheClearHook,
} from '@/data/supabase/client';
import {
  buildExplanationCacheKey,
  type CacheEntry,
  type ExplanationCacheStore,
} from '@/features/ai/cache';
import { createAiRouter } from '@/features/ai/router';
import type { AiSourceContext, AiUserSettings } from '@/features/ai/types';
import {
  generateFlashcardsWithGemini,
  generateWhatWeLearnedWithGemini,
} from '@/features/knowledge/knowledgeAiService';
import { generateSessionRecapWithGemini } from '@/features/rooms/recapAiService';
import { signInWithEmail, signOutAccount } from '@/features/rooms/roomsService';
import { organizeNoteWithGemini } from '@/features/voice/noteOrganizer';
import { signOutAccountOnly } from '@/services/accountDataService';

const mockClearAiResponseCache = jest.fn(async () => undefined);
const mockGetFirstAsync = jest.fn();
const mockRunAsync = jest.fn();
jest.mock('@/data/sqlite/database', () => ({
  GUEST_USER_ID: 'local-guest',
  getDatabase: async () => ({
    getFirstAsync: (...args: unknown[]) => mockGetFirstAsync(...args),
    runAsync: (...args: unknown[]) => mockRunAsync(...args),
  }),
}));

const mockRunRoutedAiTask = jest.fn();
jest.mock('@/features/ai/sharedRouter', () => ({
  runRoutedAiTask: (...args: unknown[]) => mockRunRoutedAiTask(...args),
}));

jest.mock('@/data/sqlite/aiRepositories', () => {
  const actual = jest.requireActual('@/data/sqlite/aiRepositories');
  return {
    ...actual,
    clearAiResponseCache: () => mockClearAiResponseCache(),
  };
});

const mockSignOut = jest.fn(async () => undefined);
const mockSignInWithPassword = jest.fn();
const mockGetSession = jest.fn();
let mockAuthListener: ((event: string, session: { user: { id: string } } | null) => void) | null = null;
const mockGetSupabaseClient = jest.fn();

jest.mock('@/data/supabase/client', () => {
  const actual = jest.requireActual('@/data/supabase/client');
  return {
    ...actual,
    getSupabaseClient: (...args: unknown[]) => mockGetSupabaseClient(...args),
  };
});

const BASE_SETTINGS: AiUserSettings = {
  geminiEnabled: true,
  nvidiaEnabled: false,
  allowFallbackOnInvalidKey: false,
  geminiModel: 'gemini-3.5-flash-lite',
  nvidiaModel: 'z-ai/glm-5.3-flash',
  defaultLanguage: 'en',
};

const BASE_CONTEXT: AiSourceContext = {
  bookId: 'book-42',
  bookTitle: 'Riyad as-Salihin',
  bookAuthor: 'Imam an-Nawawi',
  bookEdition: 'Darussalam 1999',
  chapterLabel: 'Chapter 1: Sincerity',
  locatorType: 'pdf_page',
  locatorValue: '12',
  selectedText: 'Actions are judged by intentions.',
  beforeText: 'He opened the chapter with a verse about devotion.',
  afterText: 'Whoever migrates for Allah and His Messenger.',
};

const VALID_JSON = (meaning: string) =>
  JSON.stringify({
    meaning_in_context: meaning,
    simple_explanation: 'Simple explanation for testing.',
    example: null,
    important_terms: [],
    source_claims: [],
    uncertainty_note: null,
    follow_up_questions: [],
    scholar_referral_note: null,
  });

function createInMemoryCache(): ExplanationCacheStore & { entries: Map<string, CacheEntry> } {
  const entries = new Map<string, CacheEntry>();
  return {
    entries,
    async get(cacheKey: string, ownerId?: string) {
      const entry = entries.get(cacheKey);
      if (!entry) return null;
      if (ownerId && entry.ownerId && entry.ownerId !== ownerId) return null;
      return entry;
    },
    async set(entry: CacheEntry) {
      entries.set(entry.cacheKey, entry);
    },
    async clear() {
      entries.clear();
    },
    async clearForOwner(ownerId: string) {
      for (const [k, v] of entries.entries()) {
        if (v.ownerId === ownerId) entries.delete(k);
      }
    },
  };
}

describe('AI explanation cache privacy, correctness, and entity scopes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthListener = null;
    mockGetSupabaseClient.mockReturnValue({
      auth: {
        signOut: mockSignOut,
        signInWithPassword: mockSignInWithPassword,
        getSession: mockGetSession,
        onAuthStateChange: (cb: (event: string, session: { user: { id: string } } | null) => void) => {
          mockAuthListener = cb;
          return { data: { subscription: { unsubscribe: jest.fn() } } };
        },
      },
    });
  });

  afterEach(() => {
    registerAuthCacheClearHook(null);
    __resetSupabaseClientForTests();
  });

  it('prevents User B from reading User A cached explanation even for identical book, locator, and text', async () => {
    const cache = createInMemoryCache();
    let activeUser = 'user-a';
    let callCount = 0;

    const router = createAiRouter({
      cache,
      getOwnerId: async () => activeUser,
      getKey: async () => 'AIzaFakeTestKey123456',
      callGemini: async () => {
        callCount += 1;
        return {
          rawText: VALID_JSON(
            callCount === 1 ? 'User A explanation' : 'User B fresh explanation'
          ),
          model: 'gemini-3.5-flash-lite',
          timeToFirstTokenMs: 100,
          streamed: false,
        };
      },
      callNvidia: async () => {
        throw new Error('Unexpected NVIDIA call');
      },
    });

    // User A generates and caches explanation
    const resA1 = await router.explain({
      requestId: 'a-1',
      task: 'explain_selection',
      context: BASE_CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: BASE_SETTINGS,
    });
    expect(resA1.fromCache).toBe(false);
    expect(resA1.data.meaning_in_context).toBe('User A explanation');

    // User A hits own cache
    const resA2 = await router.explain({
      requestId: 'a-2',
      task: 'explain_selection',
      context: BASE_CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: BASE_SETTINGS,
    });
    expect(resA2.fromCache).toBe(true);
    expect(callCount).toBe(1);

    // User A signs out and User B signs in (EVEN IF cache were not wiped first!)
    activeUser = 'user-b';
    const resB = await router.explain({
      requestId: 'b-1',
      task: 'explain_selection',
      context: BASE_CONTEXT,
      language: 'en',
      detail: 'simple',
      settings: BASE_SETTINGS,
    });
    expect(resB.fromCache).toBe(false);
    expect(resB.data.meaning_in_context).toBe('User B fresh explanation');
    expect(callCount).toBe(2);
    expect(cache.entries.size).toBe(2);
  });

  it('scopes SQLite cache queries by owner_id', async () => {
    const store = createSqliteExplanationCache();
    mockGetFirstAsync.mockResolvedValueOnce(null);

    await store.get('exp_abc_10', 'user-b');
    expect(mockGetFirstAsync).toHaveBeenCalledWith(
      expect.stringContaining('WHERE cache_key = ? AND owner_id = ?'),
      ['exp_abc_10', 'user-b']
    );

    await clearAiResponseCache();
    expect(mockClearAiResponseCache).toHaveBeenCalledTimes(1);
  });

  it('clears cache on normal sign-out, room sign-out, and account replacement sign-in', async () => {
    // Settings sign-out (even if remote signOut rejects offline)
    mockSignOut.mockRejectedValueOnce(new Error('Network offline'));
    await expect(signOutAccountOnly()).rejects.toThrow('Network offline');
    expect(mockClearAiResponseCache).toHaveBeenCalledTimes(1);

    // Room sign-out
    mockSignOut.mockResolvedValueOnce(undefined);
    await signOutAccount();
    expect(mockClearAiResponseCache).toHaveBeenCalledTimes(2);

    // Account replacement (User A -> User B)
    mockGetSession.mockResolvedValueOnce({ data: { session: { user: { id: 'user-a' } } } });
    mockSignInWithPassword.mockResolvedValueOnce({
      data: { session: { user: { id: 'user-b' } } },
      error: null,
    });
    await signInWithEmail('b@example.com', 'password123');
    expect(mockClearAiResponseCache).toHaveBeenCalledTimes(3);

    // Same user re-authenticating does NOT unnecessarily wipe cache
    mockGetSession.mockResolvedValueOnce({ data: { session: { user: { id: 'user-b' } } } });
    mockSignInWithPassword.mockResolvedValueOnce({
      data: { session: { user: { id: 'user-b' } } },
      error: null,
    });
    await signInWithEmail('b@example.com', 'password123');
    expect(mockClearAiResponseCache).toHaveBeenCalledTimes(3);

    // Auth state hook clears on SIGNED_OUT or user switch
    expect(mockAuthListener).toBeNull();
  });

  it('produces distinct cache keys for beforeText, afterText, chapterLabel, ownerId, and delimiter boundaries', () => {
    const baseKey = buildExplanationCacheKey({
      ownerId: 'user-a',
      context: BASE_CONTEXT,
      language: 'en',
      detail: 'simple',
      model: 'gemini-3.5-flash-lite',
      promptVersion: '1.0',
    });

    expect(
      buildExplanationCacheKey({
        ownerId: 'user-b',
        context: BASE_CONTEXT,
        language: 'en',
        detail: 'simple',
        model: 'gemini-3.5-flash-lite',
        promptVersion: '1.0',
      })
    ).not.toBe(baseKey);

    expect(
      buildExplanationCacheKey({
        ownerId: 'user-a',
        context: { ...BASE_CONTEXT, beforeText: 'Different preceding sentence.' },
        language: 'en',
        detail: 'simple',
        model: 'gemini-3.5-flash-lite',
        promptVersion: '1.0',
      })
    ).not.toBe(baseKey);

    expect(
      buildExplanationCacheKey({
        ownerId: 'user-a',
        context: { ...BASE_CONTEXT, afterText: 'Different following sentence.' },
        language: 'en',
        detail: 'simple',
        model: 'gemini-3.5-flash-lite',
        promptVersion: '1.0',
      })
    ).not.toBe(baseKey);

    expect(
      buildExplanationCacheKey({
        ownerId: 'user-a',
        context: { ...BASE_CONTEXT, chapterLabel: 'Chapter 2: Repentance' },
        language: 'en',
        detail: 'simple',
        model: 'gemini-3.5-flash-lite',
        promptVersion: '1.0',
      })
    ).not.toBe(baseKey);

    // Delimiter collision check ('|' inside fields)
    const k1 = buildExplanationCacheKey({
      ownerId: 'user-a',
      context: { ...BASE_CONTEXT, bookEdition: 'Ed|1', chapterLabel: 'Ch2' },
      language: 'en',
      detail: 'simple',
      model: 'gemini-3.5-flash-lite',
    });
    const k2 = buildExplanationCacheKey({
      ownerId: 'user-a',
      context: { ...BASE_CONTEXT, bookEdition: 'Ed', chapterLabel: '1|Ch2' },
      language: 'en',
      detail: 'simple',
      model: 'gemini-3.5-flash-lite',
    });
    expect(k1).not.toBe(k2);
  });

  it('assigns entity-specific scopeKeys for notes, room recaps, What We Learned, and flashcards', async () => {
    mockRunRoutedAiTask
      .mockResolvedValueOnce({
        rawText: '{"organized_note":"## Clean note"}',
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        usedFallback: false,
        fallbackReason: null,
        latencyMs: 50,
        timeToFirstTokenMs: 20,
        streamed: false,
      })
      .mockResolvedValueOnce({
        rawText:
          '{"summary":"Good session","key_takeaways":"Be sincere","open_questions":"","suggested_next_reading_point":"p. 20","warnings":null}',
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        usedFallback: false,
        fallbackReason: null,
        latencyMs: 60,
        timeToFirstTokenMs: 20,
        streamed: false,
      })
      .mockResolvedValueOnce({
        rawText:
          '{"what_happened":"Summary","what_we_learned":"Lesson","nasiha":"Reflect","practical_actions":"Act","questions_to_investigate":"Verify","warnings":null}',
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        usedFallback: false,
        fallbackReason: null,
        latencyMs: 70,
        timeToFirstTokenMs: 20,
        streamed: false,
      })
      .mockResolvedValueOnce({
        rawText: '{"cards":[{"question":"What is niyyah?","answer":"Intention","card_type":"flashcard"}]}',
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        usedFallback: false,
        fallbackReason: null,
        latencyMs: 80,
        timeToFirstTokenMs: 20,
        streamed: false,
      });

    await organizeNoteWithGemini({ noteId: 'note-99', noteBody: 'My raw note text' });
    expect(mockRunRoutedAiTask.mock.calls[0][0].scopeKey).toBe('note_organize:note-99');

    await generateSessionRecapWithGemini({
      room: {
        id: 'room-7',
        name: 'Seerah Circle',
        bookTitle: 'Ar-Raheeq',
        bookAuthor: 'Mubarakpuri',
        bookEdition: null,
        sharedChapterLabel: 'Ch 1',
        sharedLocatorType: 'pdf_page',
        sharedLocatorValue: '10',
      },
      readingRange: 'pp. 1-10',
      selectedSharedItems: [],
      approvedVoiceTranscript: 'We read pages 1 to 10.',
    });
    expect(mockRunRoutedAiTask.mock.calls[1][0].scopeKey).toBe('session_recap:room-7');

    await generateWhatWeLearnedWithGemini({
      sourceText: 'Passage text',
      entityKey: 'book-42|ch-1',
      language: 'en',
    });
    expect(mockRunRoutedAiTask.mock.calls[2][0].scopeKey).toBe('what_we_learned:book-42|ch-1');

    await generateFlashcardsWithGemini({
      sourceText: 'Approved note text',
      entityKey: 'vault-item-5',
      language: 'en',
    });
    expect(mockRunRoutedAiTask.mock.calls[3][0].scopeKey).toBe('flashcards:vault-item-5');
  });
});
