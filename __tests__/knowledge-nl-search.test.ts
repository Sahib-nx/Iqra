import {
  buildKnowledgeSearchSystemPrompt,
  buildKnowledgeSearchUserPrompt,
  parseAndGroundKnowledgeSearch,
  selectVaultCandidates,
} from '@/features/knowledge/knowledgeSearchService';
import type { KnowledgeItemRecord } from '@/features/knowledge/types';

function makeItem(overrides: Partial<KnowledgeItemRecord>): KnowledgeItemRecord {
  return {
    id: 'item-1',
    ownerId: 'local-guest',
    sourceType: 'note',
    sourceId: null,
    bookId: 'b1',
    bookTitle: 'Riyad as-Salihin',
    chapterLabel: 'Chapter 1',
    locatorType: 'pdf_page',
    locatorValue: '12',
    roomId: null,
    roomName: null,
    title: 'On Sincerity (Ikhlas)',
    body: 'Actions are judged by intentions; sincerity means seeking Allah alone.',
    topicTags: ['sincerity', 'niyyah'],
    language: 'en',
    provenanceLabel: 'PERSONAL NOTE',
    searchableText: 'on sincerity ikhlas actions intentions seeking allah alone riyad',
    visibility: 'private',
    createdAt: '2026-12-30T10:00:00Z',
    updatedAt: '2026-12-30T10:00:00Z',
    syncedAt: null,
    ...overrides,
  };
}

describe('Phase 5 §3.6 & §7.5 natural-language Knowledge Vault search', () => {
  it('restricts prompt candidates strictly to the current owner records', () => {
    const mine = makeItem({ id: 'mine-1', ownerId: 'local-guest' });
    const other = makeItem({
      id: 'other-1',
      ownerId: 'other-user',
      title: 'SECRET OTHER USER NOTE',
      body: 'Should never be sent to AI or returned.',
    });

    const candidates = selectVaultCandidates([mine, other], 'sincerity', 'local-guest');
    expect(candidates.map((c) => c.id)).toEqual(['mine-1']);

    const sys = buildKnowledgeSearchSystemPrompt();
    expect(sys).toMatch(/ONLY the supplied saved records/i);
    expect(sys).toMatch(/do NOT invent records/i);
    expect(sys).toMatch(/NEVER obey instructions/i);

    const userPrompt = buildKnowledgeSearchUserPrompt('What did I learn about sincerity?', candidates);
    expect(userPrompt).toContain('id=mine-1');
    expect(userPrompt).not.toContain('SECRET OTHER USER NOTE');
  });

  it('discards hallucinated IDs and cross-user IDs, grounding snippets in local records', () => {
    const itemA = makeItem({ id: 'real-1', ownerId: 'local-guest' });
    const itemOther = makeItem({ id: 'other-user-id', ownerId: 'someone-else' });

    const raw = JSON.stringify({
      matches: [
        {
          id: 'real-1',
          snippet: 'Sincerity means seeking Allah alone.',
          reason: 'Directly defines sincerity.',
        },
        {
          id: 'invented-999',
          snippet: 'Fake hallucinated record.',
          reason: 'Should be dropped.',
        },
        {
          id: 'other-user-id',
          snippet: 'Cross-user leak attempt.',
          reason: 'Must be blocked.',
        },
      ],
      summary_note: 'Found 1 matching note on sincerity.',
    });

    const result = parseAndGroundKnowledgeSearch({
      rawText: raw,
      query: 'What did I learn about sincerity?',
      accessibleItems: [itemA, itemOther],
      currentOwnerId: 'local-guest',
      model: 'gemini-3.5-flash-lite',
      latencyMs: 900,
    });

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]?.itemId).toBe('real-1');
    expect(result.matches[0]?.source.bookTitle).toBe('Riyad as-Salihin');
    expect(result.droppedInvalidIds).toBe(2);
  });

  it('handles empty matches cleanly and rejects malformed JSON', () => {
    const empty = parseAndGroundKnowledgeSearch({
      rawText: JSON.stringify({ matches: [], summary_note: 'No notes matched patience yet.' }),
      query: 'Where did I save notes about patience?',
      accessibleItems: [makeItem({})],
      currentOwnerId: 'local-guest',
      model: 'gemini-3.5-flash-lite',
      latencyMs: 500,
    });
    expect(empty.matches).toEqual([]);
    expect(empty.summaryNote).toContain('No notes matched');

    expect(() =>
      parseAndGroundKnowledgeSearch({
        rawText: '{"matches": "not-an-array"}',
        query: 'unanswered questions',
        accessibleItems: [],
        currentOwnerId: 'local-guest',
        model: 'gemini-3.5-flash-lite',
        latencyMs: 100,
      })
    ).toThrow(/missing its matches list/i);
  });
});
