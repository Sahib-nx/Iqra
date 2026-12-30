import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import {
  deleteKnowledgeItem,
  listFlashcards,
  listKnowledgeItems,
  listPendingVaultOutboxOps,
  reviewFlashcard,
  saveFlashcard,
  saveKnowledgeItem,
  saveLearningRecap,
} from '@/data/sqlite/knowledgeRepositories';
import {
  extractUniqueFilterOptions,
  filterKnowledgeItems,
} from '@/features/knowledge/vaultSearch';

jest.mock('expo-crypto', () => ({
  randomUUID: () => (jest.requireActual('node:crypto') as typeof import('node:crypto')).randomUUID(),
}));

function buildMigratedMemoryDb() {
  const schemaSrc = fs.readFileSync('src/data/sqlite/schema.ts', 'utf8');
  const re = /sql:\s*`([\s\S]*?)`/g;
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = re.exec(schemaSrc)) !== null) {
    db.exec(m[1]!);
    count += 1;
  }
  const adapter = {
    async runAsync(sql: string, params: unknown[] = []) {
      return db.prepare(sql).run(...(params as never[]));
    },
    async getFirstAsync<T>(sql: string, params: unknown[] = []): Promise<T | null> {
      const row = db.prepare(sql).get(...(params as never[])) as T | undefined;
      return row ?? null;
    },
    async getAllAsync<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      return db.prepare(sql).all(...(params as never[])) as T[];
    },
  };
  return { db, adapter, migrationCount: count };
}

describe('Phase 5 SQLite v6 Vault CRUD, search, filters, isolation & SR persistence', () => {
  it('applies migrations v1..v6 cleanly, supports CRUD/filters, and isolates owners', async () => {
    const { adapter, migrationCount } = buildMigratedMemoryDb();
    expect(migrationCount).toBeGreaterThanOrEqual(6);

    const a = await saveKnowledgeItem(
      {
        sourceType: 'explanation',
        bookTitle: 'Riyad as-Salihin',
        chapterLabel: 'Chapter 1',
        roomName: 'Evening Circle',
        title: 'Meaning of Niyyah',
        body: 'Sincere intention shapes deeds.',
        topicTags: ['niyyah', 'sincerity'],
        language: 'en',
        provenanceLabel: 'AI EXPLANATION · GEMINI',
      },
      adapter as never
    );

    await saveKnowledgeItem(
      {
        sourceType: 'reflection',
        bookTitle: 'Seerah Notes',
        chapterLabel: 'Chapter 4',
        title: 'صبر کی اہمیت',
        body: 'مشکل وقت میں صبر اور استقامت',
        topicTags: ['sabr'],
        language: 'ur',
      },
      adapter as never
    );

    await saveLearningRecap(
      {
        bookTitle: 'Riyad as-Salihin',
        chapterLabel: 'Chapter 1',
        title: 'Learned Ch 1',
        whatHappened: 'Opening chapter overview',
        whatWeLearned: '- Actions follow intentions',
        nasiha: 'Pause and check intention before acting.',
        practicalActions: '- Start study with bismillah',
        questionsToInvestigate: '- Check commentary nuances',
        ourReflections: 'Needed reminder today',
        aiGenerated: true,
        aiModel: 'gemini-3.5-flash-lite',
      },
      adapter as never
    );

    const items = await listKnowledgeItems('local-guest', adapter as never);
    expect(items).toHaveLength(3);

    // Confirm another owner sees 0 items (defense-in-depth owner scoping)
    const otherOwnerView = filterKnowledgeItems(items, { query: 'niyyah' }, 'other-user');
    expect(otherOwnerView).toHaveLength(0);

    // Multi-facet filters
    expect(
      filterKnowledgeItems(items, { bookTitle: 'Riyad as-Salihin', roomName: 'Evening Circle' }, 'local-guest')
    ).toHaveLength(1);
    expect(filterKnowledgeItems(items, { language: 'ur' }, 'local-guest')).toHaveLength(1);
    expect(filterKnowledgeItems(items, { topic: 'sabr' }, 'local-guest')).toHaveLength(1);
    expect(filterKnowledgeItems(items, { sourceType: 'recap' }, 'local-guest')).toHaveLength(1);

    const opts = extractUniqueFilterOptions(items);
    expect(opts.books).toContain('Riyad as-Salihin');
    expect(opts.topics).toContain('niyyah');
    expect(opts.rooms).toContain('Evening Circle');

    // Flashcard create & spaced repetition review
    const card = await saveFlashcard(
      {
        sourceId: a.id,
        bookTitle: 'Riyad as-Salihin',
        question: 'What is niyyah?',
        answer: 'Sincere intention.',
        cardType: 'flashcard',
      },
      adapter as never
    );
    const reviewed = await reviewFlashcard(
      card.id,
      'good',
      Date.parse('2026-12-30T12:00:00Z'),
      adapter as never
    );
    expect(reviewed.reps).toBe(1);
    expect(reviewed.intervalDays).toBe(1);

    const storedCards = await listFlashcards('local-guest', adapter as never);
    expect(storedCards).toHaveLength(1);

    // Delete & verify outbox queued
    await deleteKnowledgeItem(a.id, adapter as never);
    const afterDelete = await listKnowledgeItems('local-guest', adapter as never);
    expect(afterDelete).toHaveLength(2);

    const outbox = await listPendingVaultOutboxOps(adapter as never);
    expect(outbox.length).toBeGreaterThanOrEqual(5);
  });
});
