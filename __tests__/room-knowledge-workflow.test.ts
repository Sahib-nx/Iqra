import {
  computeRoomKnowledgeCounts,
  filterRoomSharedItems,
} from '@/features/rooms/roomKnowledge';
import {
  fetchRoomDetail,
  RoomAccessDeniedError,
  shareItemWithOutbox,
} from '@/features/rooms/roomsService';

// Stateful in-memory simulation of BOTH Postgres (with RLS + UNIQUE(room_id, author_id, source_digest))
// and local SQLite cache tables to exercise the REAL shareItemWithOutbox -> fetchRoomDetail -> RoomKnowledgeTab pipeline.
const mockState = {
  activeUserId: 'user-a',
  activeUserEmail: 'aminah@test.local',
  remoteRooms: [] as Record<string, unknown>[],
  remoteMembers: [] as Record<string, unknown>[],
  remoteCollections: [] as Record<string, unknown>[],
  remoteSharedItems: [] as Record<string, unknown>[],
  remoteRecaps: [] as Record<string, unknown>[],
  remoteEvents: [] as Record<string, unknown>[],
  localSharedCache: [] as Record<string, unknown>[],
  localOutbox: [] as Record<string, unknown>[],
  isActiveMember(roomId: string, userId: string): boolean {
    return mockState.remoteMembers.some(
      (m) => m.room_id === roomId && m.user_id === userId && m.status === 'active'
    );
  },
};

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  randomUUID: () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nodeCrypto = require('node:crypto') as typeof import('node:crypto');
    return nodeCrypto.randomUUID();
  },
  digestStringAsync: async (_alg: string, input: string) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nodeCrypto = require('node:crypto') as typeof import('node:crypto');
    return nodeCrypto.createHash('sha256').update(input).digest('hex');
  },
}));

jest.mock('@/data/sqlite/aiRepositories', () => ({
  clearAiResponseCache: jest.fn(async () => {}),
}));

jest.mock('@/data/sqlite/roomRepositories', () => ({
  cacheRooms: jest.fn(async () => {}),
  cacheRoomDetail: jest.fn(async (bundle: { sharedItems: Record<string, unknown>[] }) => {
    mockState.localSharedCache = bundle.sharedItems.map((item) => ({
      room_id: item.roomId,
      author_id: item.authorId,
      source_digest: item.sourceDigest,
      id: item.id,
    }));
  }),
  enqueueRoomOutboxOp: jest.fn(async (op: Record<string, unknown>) => {
    mockState.localOutbox.push(op);
  }),
  hasCachedSharedItemWithDigest: jest.fn(
    async (roomId: string, sourceDigest: string, authorId?: string | null) =>
      mockState.localSharedCache.some(
        (r) =>
          r.room_id === roomId &&
          r.source_digest === sourceDigest &&
          (!authorId || r.author_id === authorId)
      )
  ),
  upsertCachedSharedItem: jest.fn(async (item: Record<string, unknown>) => {
    const idx = mockState.localSharedCache.findIndex((r) => r.id === item.id);
    const row = {
      id: item.id,
      room_id: item.roomId,
      author_id: item.authorId,
      source_digest: item.sourceDigest,
    };
    if (idx >= 0) mockState.localSharedCache[idx] = row;
    else mockState.localSharedCache.push(row);
  }),
  listPendingRoomOutboxOps: jest.fn(async () => []),
  markRoomOutboxOpFailed: jest.fn(async () => {}),
  markRoomOutboxOpSynced: jest.fn(async () => {}),
  pruneCachedRoomsNotIn: jest.fn(async () => {}),
  removeCachedRoom: jest.fn(async (roomId: string) => {
    mockState.localSharedCache = mockState.localSharedCache.filter((r) => r.room_id !== roomId);
  }),
  removeCachedSharedItem: jest.fn(async (itemId: string) => {
    mockState.localSharedCache = mockState.localSharedCache.filter((r) => r.id !== itemId);
  }),
  upsertCachedStudyCollection: jest.fn(async () => {}),
}));

function mockMakeQuery(table: string) {
  let filterRoomId: string | null = null;

  const selectRows = () => {
    if (table === 'reading_rooms') {
      const row = mockState.remoteRooms.find(
        (r) => r.id === filterRoomId && mockState.isActiveMember(String(r.id), mockState.activeUserId)
      );
      if (!row) {
        return { data: null, error: { code: 'PGRST116', message: '0 rows' } };
      }
      return { data: row, error: null };
    }
    if (table === 'room_members') {
      return {
        data: mockState.remoteMembers.filter(
          (m) => m.room_id === filterRoomId && mockState.isActiveMember(String(m.room_id), mockState.activeUserId)
        ),
        error: null,
      };
    }
    if (table === 'room_study_collections') {
      return {
        data: mockState.remoteCollections.filter(
          (c) => c.room_id === filterRoomId && mockState.isActiveMember(String(c.room_id), mockState.activeUserId)
        ),
        error: null,
      };
    }
    if (table === 'room_shared_items') {
      return {
        data: mockState.remoteSharedItems.filter(
          (i) => i.room_id === filterRoomId && mockState.isActiveMember(String(i.room_id), mockState.activeUserId)
        ),
        error: null,
      };
    }
    if (table === 'room_session_recaps') {
      return {
        data: mockState.remoteRecaps.filter(
          (r) => r.room_id === filterRoomId && mockState.isActiveMember(String(r.room_id), mockState.activeUserId)
        ),
        error: null,
      };
    }
    return { data: [], error: null };
  };

  const chain = {
    select: () => chain,
    eq: (col: string, val: string) => {
      if (col === 'id' || col === 'room_id') filterRoomId = val;
      return chain;
    },
    order: () => chain,
    single: async () => selectRows(),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(selectRows()).then(resolve),
    insert: (payload: Record<string, unknown>) => {
      if (table === 'room_shared_items') {
        const roomId = String(payload.room_id);
        const authorId = String(payload.author_id);
        if (!mockState.isActiveMember(roomId, mockState.activeUserId) || authorId !== mockState.activeUserId) {
          return {
            error: { code: '42501', message: 'row-level security violation' },
            select: () => ({
              single: async () => ({
                data: null,
                error: { code: '42501', message: 'row-level security violation' },
              }),
            }),
          };
        }
        const dup = mockState.remoteSharedItems.some(
          (i) =>
            i.room_id === roomId &&
            i.author_id === authorId &&
            i.source_digest === payload.source_digest
        );
        if (dup) {
          return {
            error: { code: '23505', message: 'duplicate key value violates unique constraint' },
            select: () => ({
              single: async () => ({
                data: null,
                error: { code: '23505', message: 'duplicate key value violates unique constraint' },
              }),
            }),
          };
        }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const nodeCrypto = require('node:crypto') as typeof import('node:crypto');
        const row = {
          id: nodeCrypto.randomUUID(),
          version: 1,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...payload,
        };
        mockState.remoteSharedItems.push(row);
        return {
          error: null,
          select: () => ({
            single: async () => ({ data: row, error: null }),
          }),
        };
      }
      if (table === 'room_events') {
        mockState.remoteEvents.push(payload);
      }
      return { error: null };
    },
  };
  return chain;
}

jest.mock('@/data/supabase/client', () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: async () => ({
        data: {
          session: {
            user: { id: mockState.activeUserId, email: mockState.activeUserEmail },
          },
        },
        error: null,
      }),
      getUser: async () => ({
        data: { user: { id: mockState.activeUserId, email: mockState.activeUserEmail } },
        error: null,
      }),
    },
    from: (table: string) => mockMakeQuery(table),
  }),
}));

describe('Room Knowledge end-to-end persistence, retrieval, dedup & RLS workflow', () => {
  const ROOM_ID = 'room-seerah-1';
  const COLL_ID = 'coll-chapter-4';

  beforeEach(() => {
    mockState.activeUserId = 'user-a';
    mockState.activeUserEmail = 'aminah@test.local';
    mockState.remoteRooms = [
      {
        id: ROOM_ID,
        name: 'Seerah Study Circle',
        description: 'Weekly reading group',
        owner_id: 'user-a',
        book_title: 'The Sealed Nectar',
        book_author: 'Safiur Rahman Mubarakpuri',
        book_edition: 'Darussalam 2002',
        book_format: 'pdf',
        book_language: 'en',
        book_total_pages: 500,
        book_fingerprint: null,
        shared_locator_type: 'pdf_page',
        shared_locator_value: '68',
        shared_chapter_label: 'Chapter 4',
        shared_progress_percent: 14,
        location_version: 1,
        created_at: '2027-01-01T00:00:00Z',
        updated_at: '2027-01-01T00:00:00Z',
      },
    ];
    mockState.remoteMembers = [
      {
        id: 'm1',
        room_id: ROOM_ID,
        user_id: 'user-a',
        display_name: 'Aminah',
        role: 'owner',
        status: 'active',
        joined_at: '2027-01-01T00:00:00Z',
        revoked_at: null,
        updated_at: '2027-01-01T00:00:00Z',
      },
      {
        id: 'm2',
        room_id: ROOM_ID,
        user_id: 'user-b',
        display_name: 'Bilal',
        role: 'member',
        status: 'active',
        joined_at: '2027-01-01T00:00:00Z',
        revoked_at: null,
        updated_at: '2027-01-01T00:00:00Z',
      },
    ];
    mockState.remoteCollections = [
      {
        id: COLL_ID,
        room_id: ROOM_ID,
        created_by: 'user-a',
        title: 'Chapter 4 · Early Makkah',
        collection_type: 'chapter',
        description: '',
        created_at: '2027-01-01T00:00:00Z',
        updated_at: '2027-01-01T00:00:00Z',
      },
    ];
    mockState.remoteSharedItems = [];
    mockState.remoteRecaps = [];
    mockState.remoteEvents = [];
    mockState.localSharedCache = [];
    mockState.localOutbox = [];
  });

  it('saves an AI explanation into Room Knowledge, lets another active member retrieve it, prevents same-author duplicates, allows independent share by another member, and denies revoked/non-members', async () => {
    // 1. User A shares an AI explanation into Room Knowledge with full attribution & collection
    const shareRes = await shareItemWithOutbox({
      roomId: ROOM_ID,
      itemType: 'ai_explanation',
      collectionId: COLL_ID,
      title: 'Meaning of Sabr in Chapter 4',
      body: '**Source:** The Sealed Nectar (Darussalam 2002) · Chapter 4 · Page 68\n\nSteadfast patience.',
      bookTitle: 'The Sealed Nectar (Darussalam 2002)',
      chapterLabel: 'Chapter 4',
      locatorType: 'pdf_page',
      locatorValue: '68',
      language: 'en',
      provenanceLabel: 'AI EXPLANATION · GEMINI (gemini-3.5-flash-lite)',
      aiWarnings: 'One cited reference is unverified.',
    });
    expect(shareRes.synced).toBe(true);
    expect(shareRes.duplicate).toBeUndefined();
    expect(mockState.remoteSharedItems).toHaveLength(1);
    expect(mockState.localSharedCache).toHaveLength(1);
    expect(mockState.remoteEvents.some((e) => e.event_type === 'item_shared')).toBe(true);

    // 2. User A tries to share the exact same explanation again -> blocked as duplicate
    const dupRes = await shareItemWithOutbox({
      roomId: ROOM_ID,
      itemType: 'ai_explanation',
      collectionId: COLL_ID,
      title: 'Meaning of Sabr in Chapter 4',
      body: '**Source:** The Sealed Nectar (Darussalam 2002) · Chapter 4 · Page 68\n\nSteadfast patience.',
      bookTitle: 'The Sealed Nectar (Darussalam 2002)',
      chapterLabel: 'Chapter 4',
      locatorType: 'pdf_page',
      locatorValue: '68',
      language: 'en',
      provenanceLabel: 'AI EXPLANATION · GEMINI (gemini-3.5-flash-lite)',
      aiWarnings: 'One cited reference is unverified.',
    });
    expect(dupRes.duplicate).toBe(true);
    expect(mockState.remoteSharedItems).toHaveLength(1);

    // 3. Active Member B retrieves Room → Knowledge and sees the exact item & attribution
    mockState.activeUserId = 'user-b';
    mockState.activeUserEmail = 'bilal@test.local';
    const detailB = await fetchRoomDetail(ROOM_ID);
    const counts = computeRoomKnowledgeCounts(detailB.sharedItems, detailB.recaps);
    expect(counts.explanations).toBe(1);
    expect(counts.total).toBe(1);

    const explanationsTab = filterRoomSharedItems(detailB.sharedItems, {
      category: 'explanations',
      collectionId: COLL_ID,
    });
    expect(explanationsTab).toHaveLength(1);
    expect(explanationsTab[0]?.authorId).toBe('user-a');
    expect(explanationsTab[0]?.bookTitle).toBe('The Sealed Nectar (Darussalam 2002)');
    expect(explanationsTab[0]?.chapterLabel).toBe('Chapter 4');
    expect(explanationsTab[0]?.locatorValue).toBe('68');
    expect(explanationsTab[0]?.collectionId).toBe(COLL_ID);
    expect(explanationsTab[0]?.provenanceLabel).toBe('AI EXPLANATION · GEMINI (gemini-3.5-flash-lite)');
    expect(explanationsTab[0]?.aiWarnings).toBe('One cited reference is unverified.');

    // 4. Member B sharing the same text independently is NOT falsely blocked by Member A's cached source_digest!
    const shareB = await shareItemWithOutbox({
      roomId: ROOM_ID,
      itemType: 'ai_explanation',
      collectionId: COLL_ID,
      title: 'Meaning of Sabr in Chapter 4',
      body: '**Source:** The Sealed Nectar (Darussalam 2002) · Chapter 4 · Page 68\n\nSteadfast patience.',
      bookTitle: 'The Sealed Nectar (Darussalam 2002)',
      chapterLabel: 'Chapter 4',
      locatorType: 'pdf_page',
      locatorValue: '68',
      language: 'en',
      provenanceLabel: 'AI EXPLANATION · GEMINI (gemini-3.5-flash-lite)',
      aiWarnings: 'One cited reference is unverified.',
    });
    expect(shareB.synced).toBe(true);
    expect(shareB.duplicate).toBeUndefined();
    expect(mockState.remoteSharedItems).toHaveLength(2);

    // 5. Non-member / revoked member is denied access & local cache cleared
    mockState.activeUserId = 'user-outsider';
    mockState.activeUserEmail = 'outsider@test.local';
    await expect(fetchRoomDetail(ROOM_ID)).rejects.toBeInstanceOf(RoomAccessDeniedError);
    expect(mockState.localSharedCache).toHaveLength(0);
    expect(mockState.localOutbox).toHaveLength(0);
  });
});
