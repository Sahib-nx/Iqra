import * as Crypto from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { BookLanguage } from '@/domain/models';
import {
  CURATED_SEERAH_ANCHORS,
  type HistoryConfidence,
  type HistoryConflictingReport,
  type HistoryEntryRecord,
  type HistoryEntryType,
  type HistoryPeriodKey,
  type HistorySourceAttribution,
} from '@/features/history/types';
import { getDatabase, GUEST_USER_ID } from './database';

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export async function listHistoryEntries(
  dbOverride?: SQLiteDatabase
): Promise<HistoryEntryRecord[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = await db.getAllAsync<{
    id: string;
    owner_id: string;
    entry_type: HistoryEntryType;
    period_key: HistoryPeriodKey;
    sort_order: number;
    title: string;
    title_ur: string | null;
    date_label: string;
    summary: string;
    summary_ur: string | null;
    confidence: HistoryConfidence;
    sources_json: string;
    conflicting_reports_json: string;
    related_people_json: string;
    related_places_json: string;
    linked_book_id: string | null;
    linked_vault_item_id: string | null;
    language: BookLanguage;
    is_curated: number;
    created_at: string;
    updated_at: string;
  }>(
    'SELECT * FROM history_entries WHERE owner_id = ? ORDER BY sort_order ASC, created_at ASC;',
    [GUEST_USER_ID]
  );

  const userEntries: HistoryEntryRecord[] = rows.map((r) => ({
    id: r.id,
    ownerId: r.owner_id,
    entryType: r.entry_type,
    periodKey: r.period_key,
    sortOrder: r.sort_order,
    title: r.title,
    titleUr: r.title_ur,
    dateLabel: r.date_label,
    summary: r.summary,
    summaryUr: r.summary_ur,
    confidence: r.confidence,
    sources: parseJsonArray<HistorySourceAttribution>(r.sources_json),
    conflictingReports: parseJsonArray<HistoryConflictingReport>(r.conflicting_reports_json),
    relatedPeople: parseJsonArray<string>(r.related_people_json),
    relatedPlaces: parseJsonArray<string>(r.related_places_json),
    linkedBookId: r.linked_book_id,
    linkedVaultItemId: r.linked_vault_item_id,
    language: r.language,
    isCurated: r.is_curated === 1,
    visibility: 'private',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  return [...CURATED_SEERAH_ANCHORS, ...userEntries].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt)
  );
}

export async function saveHistoryEntry(
  input: {
    id?: string;
    entryType: HistoryEntryType;
    periodKey: HistoryPeriodKey;
    sortOrder?: number;
    title: string;
    titleUr?: string | null;
    dateLabel: string;
    summary: string;
    summaryUr?: string | null;
    confidence: HistoryConfidence;
    sources: HistorySourceAttribution[];
    conflictingReports?: HistoryConflictingReport[];
    relatedPeople?: string[];
    relatedPlaces?: string[];
    linkedBookId?: string | null;
    linkedVaultItemId?: string | null;
    language?: BookLanguage;
  },
  dbOverride?: SQLiteDatabase
): Promise<HistoryEntryRecord> {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) {
    throw new Error('Title is required for a history entry.');
  }
  if (input.sources.length === 0 || !input.sources[0]?.label.trim()) {
    throw new Error('Provide at least one source note or attribution label.');
  }

  const db = dbOverride ?? (await getDatabase());
  const id = input.id ?? Crypto.randomUUID();
  const ts = new Date().toISOString();
  const sortOrder = input.sortOrder ?? 100;
  const conflicting = input.conflictingReports ?? [];
  const people = input.relatedPeople ?? [];
  const places = input.relatedPlaces ?? [];
  const language: BookLanguage = input.language ?? 'en';

  await db.runAsync(
    `INSERT INTO history_entries (
       id, owner_id, entry_type, period_key, sort_order, title, title_ur, date_label,
       summary, summary_ur, confidence, sources_json, conflicting_reports_json,
       related_people_json, related_places_json, linked_book_id, linked_vault_item_id,
       language, is_curated, visibility, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'private', ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       title_ur = excluded.title_ur,
       date_label = excluded.date_label,
       summary = excluded.summary,
       summary_ur = excluded.summary_ur,
       confidence = excluded.confidence,
       sources_json = excluded.sources_json,
       conflicting_reports_json = excluded.conflicting_reports_json,
       related_people_json = excluded.related_people_json,
       related_places_json = excluded.related_places_json,
       linked_book_id = excluded.linked_book_id,
       linked_vault_item_id = excluded.linked_vault_item_id,
       updated_at = excluded.updated_at;`,
    [
      id,
      GUEST_USER_ID,
      input.entryType,
      input.periodKey,
      sortOrder,
      cleanTitle,
      input.titleUr?.trim() || null,
      input.dateLabel.trim(),
      input.summary.trim(),
      input.summaryUr?.trim() || null,
      input.confidence,
      JSON.stringify(input.sources),
      JSON.stringify(conflicting),
      JSON.stringify(people),
      JSON.stringify(places),
      input.linkedBookId ?? null,
      input.linkedVaultItemId ?? null,
      language,
      ts,
      ts,
    ]
  );

  return {
    id,
    ownerId: GUEST_USER_ID,
    entryType: input.entryType,
    periodKey: input.periodKey,
    sortOrder,
    title: cleanTitle,
    titleUr: input.titleUr?.trim() || null,
    dateLabel: input.dateLabel.trim(),
    summary: input.summary.trim(),
    summaryUr: input.summaryUr?.trim() || null,
    confidence: input.confidence,
    sources: input.sources,
    conflictingReports: conflicting,
    relatedPeople: people,
    relatedPlaces: places,
    linkedBookId: input.linkedBookId ?? null,
    linkedVaultItemId: input.linkedVaultItemId ?? null,
    language,
    isCurated: false,
    visibility: 'private',
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function deleteHistoryEntry(
  id: string,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync('DELETE FROM history_entries WHERE id = ? AND owner_id = ?;', [
    id,
    GUEST_USER_ID,
  ]);
}
