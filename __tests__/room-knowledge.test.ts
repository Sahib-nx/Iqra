import {
  buildWhatWeLearnedShareBody,
  computeRoomKnowledgeCounts,
  computeShareSourceDigest,
  DEFAULT_RECAP_SHARE_SECTIONS,
  filterRoomRecaps,
  filterRoomSharedItems,
  mapRoomItemTypeToCategory,
  mapVaultSourceTypeToRoomItemType,
  parseRevisionSetPayload,
  serializeRevisionSetPayload,
} from '@/features/rooms/roomKnowledge';
import { flushRoomOutbox, type RoomOutboxItem } from '@/features/rooms/syncEngine';
import type { LearningRecapRecord } from '@/features/knowledge/types';
import type {
  RoomSessionRecap,
  RoomSharedItem,
  RoomSharedItemType,
} from '@/features/rooms/types';

jest.mock('expo-crypto', () => {
  const nodeCrypto = jest.requireActual('node:crypto') as {
    createHash: (alg: string) => {
      update: (s: string) => { digest: (enc: string) => string };
    };
  };
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA256' },
    digestStringAsync: async (_alg: string, value: string): Promise<string> =>
      nodeCrypto.createHash('sha256').update(value).digest('hex'),
  };
});

function makeSharedItem(overrides: Partial<RoomSharedItem>): RoomSharedItem {
  return {
    id: 'si-1',
    roomId: 'room-1',
    authorId: 'user-a',
    authorName: 'Amina',
    itemType: 'note',
    collectionId: null,
    title: 'On Sincerity',
    body: 'Actions are judged by intentions.',
    bookTitle: 'Riyad as-Salihin',
    chapterLabel: 'Chapter 1',
    locatorType: 'pdf_page',
    locatorValue: '12',
    language: 'en',
    provenanceLabel: 'SHARED NOTE',
    aiWarnings: null,
    sourceDigest: null,
    version: 1,
    createdAt: '2026-12-30T10:00:00Z',
    updatedAt: '2026-12-30T10:00:00Z',
    ...overrides,
  };
}

function makeRecap(overrides: Partial<RoomSessionRecap>): RoomSessionRecap {
  return {
    id: 'rec-1',
    roomId: 'room-1',
    createdBy: 'user-a',
    readingRange: 'Pages 1–12',
    summary: 'Reviewed chapter on sincerity.',
    keyTakeaways: '- Check intentions before acting.',
    sharedQuestions: '- How do we renew niyyah daily?',
    nextReadingPoint: 'Page 13',
    approvedVoiceTranscript: null,
    rawVoiceTranscript: null,
    aiGenerated: false,
    aiModel: null,
    aiWarnings: null,
    createdAt: '2026-12-30T11:00:00Z',
    ...overrides,
  };
}

describe('Phase 5.5 — Collaborative Room Knowledge', () => {
  it('maps every Vault content type and shared room item type to the right Room Knowledge category', () => {
    expect(mapVaultSourceTypeToRoomItemType('note')).toBe('note');
    expect(mapVaultSourceTypeToRoomItemType('explanation')).toBe('ai_explanation');
    expect(mapVaultSourceTypeToRoomItemType('reflection')).toBe('reflection');
    expect(mapVaultSourceTypeToRoomItemType('recap')).toBe('what_we_learned');
    expect(mapVaultSourceTypeToRoomItemType('term')).toBe('term');
    expect(mapVaultSourceTypeToRoomItemType('reference')).toBe('reference');

    const expected: Record<RoomSharedItemType, string> = {
      what_we_learned: 'learned',
      note: 'notes',
      reflection: 'notes',
      ai_explanation: 'explanations',
      term: 'explanations',
      reference: 'explanations',
      flashcard_deck: 'revision',
      comprehension_set: 'revision',
    };

    for (const [itemType, category] of Object.entries(expected)) {
      expect(mapRoomItemTypeToCategory(itemType as RoomSharedItemType)).toBe(category);
    }
  });

  it('keeps Our Reflections PRIVATE by default when building a shareable What We Learned recap', () => {
    const recap: LearningRecapRecord = {
      id: 'lr-1',
      ownerId: 'user-a',
      roomId: null,
      bookId: null,
      bookTitle: 'Riyad as-Salihin',
      chapterLabel: 'Ch 1',
      locatorType: null,
      locatorValue: null,
      title: 'Sincerity',
      whatHappened: 'Opening hadith discussed.',
      whatWeLearned: 'Intention determines reward.',
      nasiha: 'Check your intention quietly.',
      practicalActions: 'Pause before teaching.',
      questionsToInvestigate: 'Meaning of riya.',
      ourReflections: 'VERY PRIVATE PERSONAL THOUGHT',
      approvalStatus: 'approved',
      aiGenerated: true,
      aiModel: 'gemini-3.5-flash-lite',
      aiWarnings: null,
      language: 'en',
      visibility: 'private',
      createdAt: '2026-12-30T10:00:00Z',
      updatedAt: '2026-12-30T10:00:00Z',
    };

    expect(DEFAULT_RECAP_SHARE_SECTIONS.ourReflections).toBe(false);

    const defaultBody = buildWhatWeLearnedShareBody(recap, DEFAULT_RECAP_SHARE_SECTIONS);
    expect(defaultBody).toContain('Opening hadith discussed.');
    expect(defaultBody).toContain('Intention determines reward.');
    expect(defaultBody).not.toContain('VERY PRIVATE PERSONAL THOUGHT');

    const optedInBody = buildWhatWeLearnedShareBody(recap, {
      ...DEFAULT_RECAP_SHARE_SECTIONS,
      ourReflections: true,
    });
    expect(optedInBody).toContain('VERY PRIVATE PERSONAL THOUGHT');
  });

  it('computes deterministic source digests to prevent accidental duplicate publishing', async () => {
    const d1 = await computeShareSourceDigest({
      roomId: 'room-1',
      itemType: 'reflection',
      title: '  On  Sabr ',
      body: 'Patience   at the first strike.',
    });
    const d2 = await computeShareSourceDigest({
      roomId: 'room-1',
      itemType: 'reflection',
      title: 'on sabr',
      body: 'Patience at the first strike.',
    });
    const d3 = await computeShareSourceDigest({
      roomId: 'room-2',
      itemType: 'reflection',
      title: 'on sabr',
      body: 'Patience at the first strike.',
    });

    expect(d1).toHaveLength(64);
    expect(d1).toBe(d2);
    expect(d1).not.toBe(d3);
  });

  it('serializes and parses shared flashcard decks and comprehension sets safely', () => {
    const serialized = serializeRevisionSetPayload({
      cards: [
        { question: 'What is ikhlas?', answer: 'Sincerity for Allah alone.', cardType: 'flashcard' },
        {
          question: 'How does intention shape daily habits?',
          answer: 'Routine acts become worship with good niyyah.',
          cardType: 'comprehension',
        },
        { question: '   ', answer: 'ignored empty card', cardType: 'flashcard' },
      ],
      sourceTitle: 'Riyad as-Salihin',
      provenanceLabel: 'AI DRAFT · USER APPROVED',
    });

    const parsed = parseRevisionSetPayload(serialized);
    expect(parsed).not.toBeNull();
    expect(parsed?.cards).toHaveLength(2);
    expect(parsed?.cards[0]?.cardType).toBe('flashcard');
    expect(parsed?.cards[1]?.cardType).toBe('comprehension');
    expect(parseRevisionSetPayload('not-json')).toBeNull();
  });

  it('computes category counts and filters by study collection, language, and search query', () => {
    const items = [
      makeSharedItem({ id: '1', itemType: 'what_we_learned', collectionId: 'col-1', language: 'en' }),
      makeSharedItem({ id: '2', itemType: 'note', collectionId: 'col-1', language: 'en', title: 'Sabr Note' }),
      makeSharedItem({ id: '3', itemType: 'reflection', collectionId: 'col-2', language: 'ur', title: 'صبر' }),
      makeSharedItem({ id: '4', itemType: 'term', collectionId: 'col-1', language: 'ar', title: 'إخلاص' }),
      makeSharedItem({ id: '5', itemType: 'flashcard_deck', collectionId: 'col-2', language: 'en' }),
    ];
    const recaps = [makeRecap({ id: 'r-1' })];

    const counts = computeRoomKnowledgeCounts(items, recaps);
    expect(counts).toEqual({
      learned: 2,
      notes: 2,
      explanations: 1,
      revision: 1,
      total: 6,
    });

    expect(
      filterRoomSharedItems(items, { category: 'notes', collectionId: 'col-1' }).map((i) => i.id)
    ).toEqual(['2']);

    expect(
      filterRoomSharedItems(items, { category: 'notes', language: 'ur' }).map((i) => i.id)
    ).toEqual(['3']);

    expect(
      filterRoomSharedItems(items, { category: 'explanations', query: 'إخلاص' }).map((i) => i.id)
    ).toEqual(['4']);

    expect(filterRoomRecaps(recaps, 'niyyah')).toHaveLength(1);
    expect(filterRoomRecaps(recaps, 'unrelated')).toHaveLength(0);
  });

  it('replays offline collection creation, sharing, and author unsharing with idempotency dedup', async () => {
    const outbox: RoomOutboxItem[] = [
      {
        id: 'op-1',
        roomId: 'room-1',
        operationType: 'create_collection',
        idempotencyKey: 'coll:room-1:c1',
        payloadJson: JSON.stringify({ id: 'c1', title: 'Ch 1' }),
        baseVersion: 1,
        retryCount: 0,
        status: 'pending',
        lastError: null,
        createdAt: '2026-12-30T10:00:00Z',
      },
      {
        id: 'op-2',
        roomId: 'room-1',
        operationType: 'share_item',
        idempotencyKey: 'share:room-1:abc',
        payloadJson: JSON.stringify({ title: 'Note' }),
        baseVersion: 1,
        retryCount: 0,
        status: 'pending',
        lastError: null,
        createdAt: '2026-12-30T10:01:00Z',
      },
      // Duplicate offline submission with same idempotencyKey
      {
        id: 'op-3',
        roomId: 'room-1',
        operationType: 'share_item',
        idempotencyKey: 'share:room-1:abc',
        payloadJson: JSON.stringify({ title: 'Note' }),
        baseVersion: 1,
        retryCount: 0,
        status: 'pending',
        lastError: null,
        createdAt: '2026-12-30T10:01:05Z',
      },
      {
        id: 'op-4',
        roomId: 'room-1',
        operationType: 'unshare_item',
        idempotencyKey: 'unshare:room-1:si-9',
        payloadJson: JSON.stringify({ item_id: 'si-9', author_id: 'user-a' }),
        baseVersion: 1,
        retryCount: 0,
        status: 'pending',
        lastError: null,
        createdAt: '2026-12-30T10:02:00Z',
      },
    ];

    const sent: string[] = [];
    const synced: string[] = [];
    const res = await flushRoomOutbox({
      items: outbox,
      send: async (op) => {
        sent.push(op.id);
        return { ok: true };
      },
      onMarkSynced: async (id) => {
        synced.push(id);
      },
      onMarkFailed: async () => {},
    });

    expect(sent).toEqual(['op-1', 'op-2', 'op-4']); // op-3 skipped as duplicate
    expect(synced).toEqual(['op-1', 'op-2', 'op-3', 'op-4']);
    expect(res.syncedCount).toBe(4);
    expect(res.failedCount).toBe(0);
    expect(res.remainingCount).toBe(0);
  });
});
