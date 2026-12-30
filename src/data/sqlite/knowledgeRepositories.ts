import * as Crypto from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { BookLanguage, LocatorType } from '@/domain/models';
import { scheduleNextReview } from '@/features/knowledge/spacedRepetition';
import type {
  FlashcardRecord,
  FlashcardType,
  KnowledgeItemRecord,
  KnowledgeSourceType,
  LearningRecapRecord,
  ReviewRating,
  VaultOutboxItem,
} from '@/features/knowledge/types';
import { buildSearchableText } from '@/features/knowledge/vaultSearch';
import { getDatabase, GUEST_USER_ID } from './database';

function nowIso(): string {
  return new Date().toISOString();
}

function newId(): string {
  return Crypto.randomUUID();
}

function parseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

async function enqueueVaultOutbox(
  db: SQLiteDatabase,
  params: {
    entityType: VaultOutboxItem['entityType'];
    entityId: string;
    operation: VaultOutboxItem['operation'];
    payload: Record<string, unknown>;
  }
): Promise<void> {
  const id = newId();
  const key = `${params.entityType}:${params.entityId}:${params.operation}:${Date.now()}`;
  await db.runAsync(
    `INSERT OR IGNORE INTO vault_sync_outbox (
       id, entity_type, entity_id, operation, idempotency_key, payload_json, retry_count, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', ?);`,
    [
      id,
      params.entityType,
      params.entityId,
      params.operation,
      key,
      JSON.stringify(params.payload),
      nowIso(),
    ]
  );
}

// === Knowledge Vault CRUD ===

export async function saveKnowledgeItem(
  input: {
    id?: string;
    sourceType: KnowledgeSourceType;
    sourceId?: string | null;
    bookId?: string | null;
    bookTitle?: string | null;
    chapterLabel?: string | null;
    locatorType?: LocatorType | null;
    locatorValue?: string | null;
    roomId?: string | null;
    roomName?: string | null;
    title: string;
    body: string;
    topicTags?: string[];
    language?: BookLanguage;
    provenanceLabel?: string;
  },
  dbOverride?: SQLiteDatabase
): Promise<KnowledgeItemRecord> {
  const db = dbOverride ?? (await getDatabase());
  const id = input.id ?? newId();
  const ts = nowIso();
  const cleanTitle = input.title.trim();
  const cleanBody = input.body.trim();
  if (!cleanBody) {
    throw new Error('Knowledge item text cannot be empty.');
  }
  const tags = (input.topicTags ?? []).map((t) => t.trim()).filter(Boolean);
  const language: BookLanguage = input.language ?? 'en';
  const provenanceLabel = input.provenanceLabel?.trim() || 'PERSONAL NOTE';
  const searchableText = buildSearchableText({
    title: cleanTitle,
    body: cleanBody,
    bookTitle: input.bookTitle,
    chapterLabel: input.chapterLabel,
    roomName: input.roomName,
    topicTags: tags,
  });

  await db.runAsync(
    `INSERT INTO knowledge_items (
       id, owner_id, source_type, source_id, book_id, book_title, chapter_label,
       locator_type, locator_value, room_id, room_name, title, body,
       topic_tags_json, language, provenance_label, searchable_text,
       visibility, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       body = excluded.body,
       topic_tags_json = excluded.topic_tags_json,
       language = excluded.language,
       book_title = excluded.book_title,
       chapter_label = excluded.chapter_label,
       searchable_text = excluded.searchable_text,
       updated_at = excluded.updated_at;`,
    [
      id,
      GUEST_USER_ID,
      input.sourceType,
      input.sourceId ?? null,
      input.bookId ?? null,
      input.bookTitle ?? null,
      input.chapterLabel ?? null,
      input.locatorType ?? null,
      input.locatorValue ?? null,
      input.roomId ?? null,
      input.roomName ?? null,
      cleanTitle,
      cleanBody,
      JSON.stringify(tags),
      language,
      provenanceLabel,
      searchableText,
      ts,
      ts,
    ]
  );

  const record: KnowledgeItemRecord = {
    id,
    ownerId: GUEST_USER_ID,
    sourceType: input.sourceType,
    sourceId: input.sourceId ?? null,
    bookId: input.bookId ?? null,
    bookTitle: input.bookTitle ?? null,
    chapterLabel: input.chapterLabel ?? null,
    locatorType: input.locatorType ?? null,
    locatorValue: input.locatorValue ?? null,
    roomId: input.roomId ?? null,
    roomName: input.roomName ?? null,
    title: cleanTitle,
    body: cleanBody,
    topicTags: tags,
    language,
    provenanceLabel,
    searchableText,
    visibility: 'private',
    createdAt: ts,
    updatedAt: ts,
    syncedAt: null,
  };

  await enqueueVaultOutbox(db, {
    entityType: 'knowledge_item',
    entityId: id,
    operation: 'upsert',
    payload: {
      id,
      source_type: record.sourceType,
      source_id: record.sourceId,
      book_id: record.bookId,
      book_title: record.bookTitle,
      chapter_label: record.chapterLabel,
      locator_type: record.locatorType,
      locator_value: record.locatorValue,
      room_id: record.roomId,
      room_name: record.roomName,
      title: record.title,
      body: record.body,
      topic_tags: record.topicTags,
      language: record.language,
      provenance_label: record.provenanceLabel,
      searchable_text: record.searchableText,
      visibility: 'private',
    },
  });

  return record;
}

export async function listKnowledgeItems(
  ownerId: string = GUEST_USER_ID,
  dbOverride?: SQLiteDatabase
): Promise<KnowledgeItemRecord[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = await db.getAllAsync<{
    id: string;
    owner_id: string;
    source_type: KnowledgeSourceType;
    source_id: string | null;
    book_id: string | null;
    book_title: string | null;
    chapter_label: string | null;
    locator_type: LocatorType | null;
    locator_value: string | null;
    room_id: string | null;
    room_name: string | null;
    title: string;
    body: string;
    topic_tags_json: string;
    language: BookLanguage;
    provenance_label: string;
    searchable_text: string;
    visibility: 'private';
    created_at: string;
    updated_at: string;
    synced_at: string | null;
  }>('SELECT * FROM knowledge_items WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 300;', [
    ownerId,
  ]);

  return rows.map((r) => ({
    id: r.id,
    ownerId: r.owner_id,
    sourceType: r.source_type,
    sourceId: r.source_id,
    bookId: r.book_id,
    bookTitle: r.book_title,
    chapterLabel: r.chapter_label,
    locatorType: r.locator_type,
    locatorValue: r.locator_value,
    roomId: r.room_id,
    roomName: r.room_name,
    title: r.title,
    body: r.body,
    topicTags: parseTags(r.topic_tags_json),
    language: r.language,
    provenanceLabel: r.provenance_label,
    searchableText: r.searchable_text,
    visibility: 'private',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    syncedAt: r.synced_at,
  }));
}

export async function deleteKnowledgeItem(
  id: string,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync('DELETE FROM knowledge_items WHERE id = ? AND owner_id = ?;', [
    id,
    GUEST_USER_ID,
  ]);
  await enqueueVaultOutbox(db, {
    entityType: 'knowledge_item',
    entityId: id,
    operation: 'delete',
    payload: { id },
  });
}

// === Learning Recaps ("What We Learned") ===

export async function saveLearningRecap(
  input: {
    id?: string;
    roomId?: string | null;
    bookId?: string | null;
    bookTitle?: string | null;
    chapterLabel?: string | null;
    locatorType?: LocatorType | null;
    locatorValue?: string | null;
    title: string;
    whatHappened: string;
    whatWeLearned: string;
    nasiha: string;
    practicalActions: string;
    questionsToInvestigate: string;
    ourReflections: string;
    aiGenerated: boolean;
    aiModel?: string | null;
    aiWarnings?: string | null;
    language?: BookLanguage;
  },
  dbOverride?: SQLiteDatabase
): Promise<LearningRecapRecord> {
  const db = dbOverride ?? (await getDatabase());
  const id = input.id ?? newId();
  const ts = nowIso();
  const language: BookLanguage = input.language ?? 'en';

  await db.runAsync(
    `INSERT INTO learning_recaps (
       id, owner_id, room_id, book_id, book_title, chapter_label,
       locator_type, locator_value, title, what_happened, what_we_learned,
       nasiha, practical_actions, questions_to_investigate, our_reflections,
       approval_status, ai_generated, ai_model, ai_warnings, language,
       visibility, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?, 'private', ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       what_happened = excluded.what_happened,
       what_we_learned = excluded.what_we_learned,
       nasiha = excluded.nasiha,
       practical_actions = excluded.practical_actions,
       questions_to_investigate = excluded.questions_to_investigate,
       our_reflections = excluded.our_reflections,
       updated_at = excluded.updated_at;`,
    [
      id,
      GUEST_USER_ID,
      input.roomId ?? null,
      input.bookId ?? null,
      input.bookTitle ?? null,
      input.chapterLabel ?? null,
      input.locatorType ?? null,
      input.locatorValue ?? null,
      input.title.trim(),
      input.whatHappened.trim(),
      input.whatWeLearned.trim(),
      input.nasiha.trim(),
      input.practicalActions.trim(),
      input.questionsToInvestigate.trim(),
      input.ourReflections.trim(),
      input.aiGenerated ? 1 : 0,
      input.aiModel ?? null,
      input.aiWarnings ?? null,
      language,
      ts,
      ts,
    ]
  );

  // Also index inside central Knowledge Vault so search finds it seamlessly
  const combinedBody = [
    input.whatHappened ? `### What Happened\n${input.whatHappened.trim()}` : '',
    input.whatWeLearned ? `### What We Learned\n${input.whatWeLearned.trim()}` : '',
    input.nasiha ? `### Nasiha (Suggested Reflection)\n${input.nasiha.trim()}` : '',
    input.practicalActions ? `### Practical Actions\n${input.practicalActions.trim()}` : '',
    input.questionsToInvestigate
      ? `### Questions to Investigate\n${input.questionsToInvestigate.trim()}`
      : '',
    input.ourReflections ? `### Our Reflections\n${input.ourReflections.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  await saveKnowledgeItem(
    {
      sourceType: 'recap',
      sourceId: id,
      bookId: input.bookId,
      bookTitle: input.bookTitle,
      chapterLabel: input.chapterLabel,
      locatorType: input.locatorType,
      locatorValue: input.locatorValue,
      title: input.title.trim() || 'What We Learned',
      body: combinedBody || input.title.trim(),
      topicTags: ['what-we-learned'],
      language,
      provenanceLabel: input.aiGenerated
        ? 'AI DRAFT · USER REVIEWED'
        : 'USER REFLECTION',
    },
    db
  );

  await enqueueVaultOutbox(db, {
    entityType: 'learning_recap',
    entityId: id,
    operation: 'upsert',
    payload: {
      id,
      book_id: input.bookId ?? null,
      book_title: input.bookTitle ?? null,
      chapter_label: input.chapterLabel ?? null,
      title: input.title.trim(),
      what_happened: input.whatHappened.trim(),
      what_we_learned: input.whatWeLearned.trim(),
      nasiha: input.nasiha.trim(),
      practical_actions: input.practicalActions.trim(),
      questions_to_investigate: input.questionsToInvestigate.trim(),
      our_reflections: input.ourReflections.trim(),
      approval_status: 'approved',
      ai_generated: input.aiGenerated,
      ai_model: input.aiModel ?? null,
      ai_warnings: input.aiWarnings ?? null,
      language,
      visibility: 'private',
    },
  });

  return {
    id,
    ownerId: GUEST_USER_ID,
    roomId: input.roomId ?? null,
    bookId: input.bookId ?? null,
    bookTitle: input.bookTitle ?? null,
    chapterLabel: input.chapterLabel ?? null,
    locatorType: input.locatorType ?? null,
    locatorValue: input.locatorValue ?? null,
    title: input.title.trim(),
    whatHappened: input.whatHappened.trim(),
    whatWeLearned: input.whatWeLearned.trim(),
    nasiha: input.nasiha.trim(),
    practicalActions: input.practicalActions.trim(),
    questionsToInvestigate: input.questionsToInvestigate.trim(),
    ourReflections: input.ourReflections.trim(),
    approvalStatus: 'approved',
    aiGenerated: input.aiGenerated,
    aiModel: input.aiModel ?? null,
    aiWarnings: input.aiWarnings ?? null,
    language,
    visibility: 'private',
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function listLearningRecaps(
  ownerId: string = GUEST_USER_ID,
  dbOverride?: SQLiteDatabase
): Promise<LearningRecapRecord[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = await db.getAllAsync<{
    id: string;
    owner_id: string;
    room_id: string | null;
    book_id: string | null;
    book_title: string | null;
    chapter_label: string | null;
    locator_type: LocatorType | null;
    locator_value: string | null;
    title: string;
    what_happened: string;
    what_we_learned: string;
    nasiha: string;
    practical_actions: string;
    questions_to_investigate: string;
    our_reflections: string;
    approval_status: 'draft' | 'approved';
    ai_generated: number;
    ai_model: string | null;
    ai_warnings: string | null;
    language: BookLanguage;
    visibility: 'private';
    created_at: string;
    updated_at: string;
  }>('SELECT * FROM learning_recaps WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100;', [
    ownerId,
  ]);
  return rows.map((r) => ({
    id: r.id,
    ownerId: r.owner_id,
    roomId: r.room_id,
    bookId: r.book_id,
    bookTitle: r.book_title,
    chapterLabel: r.chapter_label,
    locatorType: r.locator_type,
    locatorValue: r.locator_value,
    title: r.title,
    whatHappened: r.what_happened,
    whatWeLearned: r.what_we_learned,
    nasiha: r.nasiha,
    practicalActions: r.practical_actions,
    questionsToInvestigate: r.questions_to_investigate,
    ourReflections: r.our_reflections,
    approvalStatus: r.approval_status,
    aiGenerated: r.ai_generated === 1,
    aiModel: r.ai_model,
    aiWarnings: r.ai_warnings,
    language: r.language,
    visibility: 'private',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

// === Flashcards & Spaced Repetition ===

export async function saveFlashcard(
  input: {
    sourceType?: string | null;
    sourceId?: string | null;
    bookId?: string | null;
    bookTitle?: string | null;
    chapterLabel?: string | null;
    locatorType?: LocatorType | null;
    locatorValue?: string | null;
    question: string;
    answer: string;
    cardType?: FlashcardType;
    provenanceLabel?: string;
  },
  dbOverride?: SQLiteDatabase
): Promise<FlashcardRecord> {
  const db = dbOverride ?? (await getDatabase());
  const id = newId();
  const ts = nowIso();
  const q = input.question.trim();
  const a = input.answer.trim();
  if (!q || !a) {
    throw new Error('Both question and answer are required.');
  }
  const cardType: FlashcardType = input.cardType ?? 'flashcard';
  const provenanceLabel = input.provenanceLabel?.trim() || 'USER APPROVED';

  await db.runAsync(
    `INSERT INTO flashcards (
       id, owner_id, source_type, source_id, book_id, book_title, chapter_label,
       locator_type, locator_value, question, answer, card_type, provenance_label,
       difficulty, reps, lapses, ease_factor, interval_days, next_review_at,
       last_reviewed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'good', 0, 0, 2.5, 0, ?, NULL, ?, ?);`,
    [
      id,
      GUEST_USER_ID,
      input.sourceType ?? null,
      input.sourceId ?? null,
      input.bookId ?? null,
      input.bookTitle ?? null,
      input.chapterLabel ?? null,
      input.locatorType ?? null,
      input.locatorValue ?? null,
      q,
      a,
      cardType,
      provenanceLabel,
      ts,
      ts,
      ts,
    ]
  );

  await enqueueVaultOutbox(db, {
    entityType: 'flashcard',
    entityId: id,
    operation: 'upsert',
    payload: {
      id,
      source_type: input.sourceType ?? null,
      source_id: input.sourceId ?? null,
      book_id: input.bookId ?? null,
      book_title: input.bookTitle ?? null,
      chapter_label: input.chapterLabel ?? null,
      question: q,
      answer: a,
      card_type: cardType,
      provenance_label: provenanceLabel,
      difficulty: 'good',
      reps: 0,
      lapses: 0,
      ease_factor: 2.5,
      interval_days: 0,
      next_review_at: ts,
    },
  });

  return {
    id,
    ownerId: GUEST_USER_ID,
    sourceType: input.sourceType ?? null,
    sourceId: input.sourceId ?? null,
    bookId: input.bookId ?? null,
    bookTitle: input.bookTitle ?? null,
    chapterLabel: input.chapterLabel ?? null,
    locatorType: input.locatorType ?? null,
    locatorValue: input.locatorValue ?? null,
    question: q,
    answer: a,
    cardType,
    provenanceLabel,
    difficulty: 'good',
    reps: 0,
    lapses: 0,
    easeFactor: 2.5,
    intervalDays: 0,
    nextReviewAt: ts,
    lastReviewedAt: null,
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function listFlashcards(
  ownerId: string = GUEST_USER_ID,
  dbOverride?: SQLiteDatabase
): Promise<FlashcardRecord[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = await db.getAllAsync<{
    id: string;
    owner_id: string;
    source_type: string | null;
    source_id: string | null;
    book_id: string | null;
    book_title: string | null;
    chapter_label: string | null;
    locator_type: LocatorType | null;
    locator_value: string | null;
    question: string;
    answer: string;
    card_type: FlashcardType;
    provenance_label: string;
    difficulty: ReviewRating;
    reps: number;
    lapses: number;
    ease_factor: number;
    interval_days: number;
    next_review_at: string;
    last_reviewed_at: string | null;
    created_at: string;
    updated_at: string;
  }>('SELECT * FROM flashcards WHERE owner_id = ? ORDER BY next_review_at ASC LIMIT 300;', [
    ownerId,
  ]);
  return rows.map((r) => ({
    id: r.id,
    ownerId: r.owner_id,
    sourceType: r.source_type,
    sourceId: r.source_id,
    bookId: r.book_id,
    bookTitle: r.book_title,
    chapterLabel: r.chapter_label,
    locatorType: r.locator_type,
    locatorValue: r.locator_value,
    question: r.question,
    answer: r.answer,
    cardType: r.card_type,
    provenanceLabel: r.provenance_label,
    difficulty: r.difficulty,
    reps: r.reps,
    lapses: r.lapses,
    easeFactor: r.ease_factor,
    intervalDays: r.interval_days,
    nextReviewAt: r.next_review_at,
    lastReviewedAt: r.last_reviewed_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function reviewFlashcard(
  cardId: string,
  rating: ReviewRating,
  nowMs: number = Date.now(),
  dbOverride?: SQLiteDatabase
): Promise<FlashcardRecord> {
  const db = dbOverride ?? (await getDatabase());
  const existing = await db.getFirstAsync<{
    id: string;
    owner_id: string;
    source_type: string | null;
    source_id: string | null;
    book_id: string | null;
    book_title: string | null;
    chapter_label: string | null;
    locator_type: LocatorType | null;
    locator_value: string | null;
    question: string;
    answer: string;
    card_type: FlashcardType;
    provenance_label: string;
    reps: number;
    lapses: number;
    ease_factor: number;
    interval_days: number;
    created_at: string;
  }>('SELECT * FROM flashcards WHERE id = ? AND owner_id = ? LIMIT 1;', [
    cardId,
    GUEST_USER_ID,
  ]);
  if (!existing) {
    throw new Error('Flashcard not found.');
  }

  const next = scheduleNextReview(
    {
      reps: existing.reps,
      lapses: existing.lapses,
      easeFactor: existing.ease_factor,
      intervalDays: existing.interval_days,
    },
    rating,
    nowMs
  );

  await db.runAsync(
    `UPDATE flashcards
     SET difficulty = ?, reps = ?, lapses = ?, ease_factor = ?,
         interval_days = ?, next_review_at = ?, last_reviewed_at = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?;`,
    [
      next.difficulty,
      next.reps,
      next.lapses,
      next.easeFactor,
      next.intervalDays,
      next.nextReviewAt,
      next.lastReviewedAt,
      next.lastReviewedAt,
      cardId,
      GUEST_USER_ID,
    ]
  );

  await enqueueVaultOutbox(db, {
    entityType: 'flashcard',
    entityId: cardId,
    operation: 'upsert',
    payload: {
      id: cardId,
      question: existing.question,
      answer: existing.answer,
      card_type: existing.card_type,
      provenance_label: existing.provenance_label,
      difficulty: next.difficulty,
      reps: next.reps,
      lapses: next.lapses,
      ease_factor: next.easeFactor,
      interval_days: next.intervalDays,
      next_review_at: next.nextReviewAt,
      last_reviewed_at: next.lastReviewedAt,
    },
  });

  return {
    id: existing.id,
    ownerId: existing.owner_id,
    sourceType: existing.source_type,
    sourceId: existing.source_id,
    bookId: existing.book_id,
    bookTitle: existing.book_title,
    chapterLabel: existing.chapter_label,
    locatorType: existing.locator_type,
    locatorValue: existing.locator_value,
    question: existing.question,
    answer: existing.answer,
    cardType: existing.card_type,
    provenanceLabel: existing.provenance_label,
    difficulty: next.difficulty,
    reps: next.reps,
    lapses: next.lapses,
    easeFactor: next.easeFactor,
    intervalDays: next.intervalDays,
    nextReviewAt: next.nextReviewAt,
    lastReviewedAt: next.lastReviewedAt,
    createdAt: existing.created_at,
    updatedAt: next.lastReviewedAt,
  };
}

export async function deleteFlashcard(
  id: string,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync('DELETE FROM flashcards WHERE id = ? AND owner_id = ?;', [
    id,
    GUEST_USER_ID,
  ]);
  await enqueueVaultOutbox(db, {
    entityType: 'flashcard',
    entityId: id,
    operation: 'delete',
    payload: { id },
  });
}

export async function listPendingVaultOutboxOps(
  dbOverride?: SQLiteDatabase
): Promise<VaultOutboxItem[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = await db.getAllAsync<{
    id: string;
    entity_type: VaultOutboxItem['entityType'];
    entity_id: string;
    operation: VaultOutboxItem['operation'];
    idempotency_key: string;
    payload_json: string;
    retry_count: number;
    status: VaultOutboxItem['status'];
    last_error: string | null;
    created_at: string;
  }>("SELECT * FROM vault_sync_outbox WHERE status IN ('pending', 'failed') ORDER BY created_at ASC;");
  return rows.map((r) => ({
    id: r.id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    operation: r.operation,
    idempotencyKey: r.idempotency_key,
    payloadJson: r.payload_json,
    retryCount: r.retry_count,
    status: r.status,
    lastError: r.last_error,
    createdAt: r.created_at,
  }));
}

export async function markVaultOutboxSynced(
  id: string,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync('DELETE FROM vault_sync_outbox WHERE id = ?;', [id]);
}

export async function markVaultOutboxFailed(
  id: string,
  retryCount: number,
  error: string,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync(
    "UPDATE vault_sync_outbox SET status = 'failed', retry_count = ?, last_error = ? WHERE id = ?;",
    [retryCount, error.slice(0, 200), id]
  );
}
