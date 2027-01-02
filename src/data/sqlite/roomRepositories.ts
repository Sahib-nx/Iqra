import * as Crypto from 'expo-crypto';

import { getDatabase } from './database';
import type { RoomOutboxItem } from '@/features/rooms/syncEngine';
import type {
  ReadingRoom,
  RoomDetailBundle,
  RoomMember,
  RoomSharedItem,
  RoomStudyCollection,
} from '@/features/rooms/types';

function nowIso(): string {
  return new Date().toISOString();
}

export async function cacheRooms(rooms: readonly ReadingRoom[]): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    for (const r of rooms) {
      await db.runAsync(
        `INSERT INTO local_rooms (
           id, name, description, owner_id, book_title, book_author, book_edition,
           book_format, book_language, book_total_pages, book_fingerprint,
           shared_locator_type, shared_locator_value, shared_chapter_label,
           shared_progress_percent, location_version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           owner_id = excluded.owner_id,
           book_title = excluded.book_title,
           book_author = excluded.book_author,
           book_edition = excluded.book_edition,
           book_format = excluded.book_format,
           book_language = excluded.book_language,
           book_total_pages = excluded.book_total_pages,
           book_fingerprint = excluded.book_fingerprint,
           shared_locator_type = excluded.shared_locator_type,
           shared_locator_value = excluded.shared_locator_value,
           shared_chapter_label = excluded.shared_chapter_label,
           shared_progress_percent = excluded.shared_progress_percent,
           location_version = excluded.location_version,
           updated_at = excluded.updated_at;`,
        [
          r.id,
          r.name,
          r.description,
          r.ownerId,
          r.bookTitle,
          r.bookAuthor,
          r.bookEdition,
          r.bookFormat,
          r.bookLanguage,
          r.bookTotalPages,
          r.bookFingerprint,
          r.sharedLocatorType,
          r.sharedLocatorValue,
          r.sharedChapterLabel,
          r.sharedProgressPercent,
          r.locationVersion,
          r.createdAt,
          r.updatedAt,
        ]
      );
    }
  });
}

export async function listCachedRooms(): Promise<ReadingRoom[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    description: string;
    owner_id: string;
    book_title: string;
    book_author: string;
    book_edition: string | null;
    book_format: ReadingRoom['bookFormat'];
    book_language: ReadingRoom['bookLanguage'];
    book_total_pages: number | null;
    book_fingerprint: string | null;
    shared_locator_type: ReadingRoom['sharedLocatorType'];
    shared_locator_value: string;
    shared_chapter_label: string | null;
    shared_progress_percent: number;
    location_version: number;
    created_at: string;
    updated_at: string;
  }>('SELECT * FROM local_rooms ORDER BY updated_at DESC;');

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    ownerId: r.owner_id,
    bookTitle: r.book_title,
    bookAuthor: r.book_author,
    bookEdition: r.book_edition,
    bookFormat: r.book_format,
    bookLanguage: r.book_language ?? 'en',
    bookTotalPages: r.book_total_pages ?? null,
    bookFingerprint: r.book_fingerprint ?? null,
    sharedLocatorType: r.shared_locator_type,
    sharedLocatorValue: r.shared_locator_value,
    sharedChapterLabel: r.shared_chapter_label,
    sharedProgressPercent: r.shared_progress_percent,
    locationVersion: r.location_version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function cacheRoomDetail(bundle: RoomDetailBundle): Promise<void> {
  const db = await getDatabase();
  await cacheRooms([bundle.room]);

  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM local_room_members WHERE room_id = ?;', [bundle.room.id]);
    for (const m of bundle.members) {
      await db.runAsync(
        `INSERT INTO local_room_members (
           id, room_id, user_id, display_name, role, status, joined_at, revoked_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          m.id,
          m.roomId,
          m.userId,
          m.displayName,
          m.role,
          m.status,
          m.joinedAt,
          m.revokedAt,
          m.updatedAt,
        ]
      );
    }

    await db.runAsync('DELETE FROM local_room_study_collections WHERE room_id = ?;', [bundle.room.id]);
    for (const col of bundle.collections) {
      await db.runAsync(
        `INSERT INTO local_room_study_collections (
           id, room_id, created_by, title, collection_type, description, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          col.id,
          col.roomId,
          col.createdBy,
          col.title,
          col.collectionType,
          col.description,
          col.createdAt,
          col.updatedAt,
        ]
      );
    }

    await db.runAsync('DELETE FROM local_room_shared_items WHERE room_id = ?;', [bundle.room.id]);
    for (const item of bundle.sharedItems) {
      await db.runAsync(
        `INSERT INTO local_room_shared_items (
           id, room_id, author_id, author_name, item_type, collection_id, title, body,
           book_title, chapter_label, locator_type, locator_value, language,
           provenance_label, ai_warnings, source_digest, version, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          item.id,
          item.roomId,
          item.authorId,
          item.authorName,
          item.itemType,
          item.collectionId,
          item.title,
          item.body,
          item.bookTitle,
          item.chapterLabel,
          item.locatorType,
          item.locatorValue,
          item.language,
          item.provenanceLabel,
          item.aiWarnings,
          item.sourceDigest,
          item.version,
          item.createdAt,
          item.updatedAt,
        ]
      );
    }

    await db.runAsync('DELETE FROM local_room_recaps WHERE room_id = ?;', [bundle.room.id]);
    for (const recap of bundle.recaps) {
      await db.runAsync(
        `INSERT INTO local_room_recaps (
           id, room_id, created_by, reading_range, summary, key_takeaways,
           shared_questions, next_reading_point, approved_voice_transcript,
           raw_voice_transcript, ai_generated, ai_model, ai_warnings, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          recap.id,
          recap.roomId,
          recap.createdBy,
          recap.readingRange,
          recap.summary,
          recap.keyTakeaways,
          recap.sharedQuestions,
          recap.nextReadingPoint,
          recap.approvedVoiceTranscript,
          recap.rawVoiceTranscript,
          recap.aiGenerated ? 1 : 0,
          recap.aiModel,
          recap.aiWarnings,
          recap.createdAt,
        ]
      );
    }
  });
}

export async function getCachedRoomDetail(roomId: string): Promise<RoomDetailBundle | null> {
  const rooms = await listCachedRooms();
  const room = rooms.find((r) => r.id === roomId);
  if (!room) return null;

  const db = await getDatabase();
  const memberRows = await db.getAllAsync<{
    id: string;
    room_id: string;
    user_id: string;
    display_name: string;
    role: RoomMember['role'];
    status: RoomMember['status'];
    joined_at: string;
    revoked_at: string | null;
    updated_at: string;
  }>('SELECT * FROM local_room_members WHERE room_id = ? ORDER BY role DESC, joined_at ASC;', [
    roomId,
  ]);

  const collectionRows = await db.getAllAsync<{
    id: string;
    room_id: string;
    created_by: string;
    title: string;
    collection_type: RoomStudyCollection['collectionType'];
    description: string;
    created_at: string;
    updated_at: string;
  }>(
    'SELECT * FROM local_room_study_collections WHERE room_id = ? ORDER BY collection_type ASC, created_at DESC;',
    [roomId]
  );

  const itemRows = await db.getAllAsync<{
    id: string;
    room_id: string;
    author_id: string;
    author_name: string;
    item_type: RoomSharedItem['itemType'];
    collection_id: string | null;
    title: string;
    body: string;
    book_title: string | null;
    chapter_label: string | null;
    locator_type: RoomSharedItem['locatorType'];
    locator_value: string | null;
    language: RoomSharedItem['language'];
    provenance_label: string;
    ai_warnings: string | null;
    source_digest: string | null;
    version: number;
    created_at: string;
    updated_at: string;
  }>('SELECT * FROM local_room_shared_items WHERE room_id = ? ORDER BY created_at DESC;', [roomId]);

  const recapRows = await db.getAllAsync<{
    id: string;
    room_id: string;
    created_by: string;
    reading_range: string;
    summary: string;
    key_takeaways: string | null;
    shared_questions: string;
    next_reading_point: string;
    approved_voice_transcript: string | null;
    raw_voice_transcript: string | null;
    ai_generated: number | null;
    ai_model: string | null;
    ai_warnings: string | null;
    created_at: string;
  }>('SELECT * FROM local_room_recaps WHERE room_id = ? ORDER BY created_at DESC;', [roomId]);

  return {
    room,
    members: memberRows.map((m) => ({
      id: m.id,
      roomId: m.room_id,
      userId: m.user_id,
      displayName: m.display_name,
      role: m.role,
      status: m.status,
      joinedAt: m.joined_at,
      revokedAt: m.revoked_at,
      updatedAt: m.updated_at,
    })),
    collections: collectionRows.map((c) => ({
      id: c.id,
      roomId: c.room_id,
      createdBy: c.created_by,
      title: c.title,
      collectionType: c.collection_type,
      description: c.description,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    })),
    sharedItems: itemRows.map((i) => ({
      id: i.id,
      roomId: i.room_id,
      authorId: i.author_id,
      authorName: i.author_name,
      itemType: i.item_type,
      collectionId: i.collection_id ?? null,
      title: i.title,
      body: i.body,
      bookTitle: i.book_title,
      chapterLabel: i.chapter_label,
      locatorType: i.locator_type,
      locatorValue: i.locator_value,
      language: i.language ?? 'en',
      provenanceLabel: i.provenance_label ?? 'SHARED NOTE',
      aiWarnings: i.ai_warnings ?? null,
      sourceDigest: i.source_digest ?? null,
      version: i.version,
      createdAt: i.created_at,
      updatedAt: i.updated_at,
    })),
    recaps: recapRows.map((r) => ({
      id: r.id,
      roomId: r.room_id,
      createdBy: r.created_by,
      readingRange: r.reading_range,
      summary: r.summary,
      keyTakeaways: r.key_takeaways ?? '',
      sharedQuestions: r.shared_questions,
      nextReadingPoint: r.next_reading_point,
      approvedVoiceTranscript: r.approved_voice_transcript ?? null,
      rawVoiceTranscript: r.raw_voice_transcript ?? null,
      aiGenerated: r.ai_generated === 1,
      aiModel: r.ai_model ?? null,
      aiWarnings: r.ai_warnings ?? null,
      createdAt: r.created_at,
    })),
  };
}

export async function removeCachedRoom(roomId: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM local_rooms WHERE id = ?;', [roomId]);
}

/**
 * Deletes locally cached rooms that are no longer returned by an authoritative
 * online query (e.g., after a member leaves or is revoked).
 */
export async function pruneCachedRoomsNotIn(activeRoomIds: readonly string[]): Promise<void> {
  const db = await getDatabase();
  if (activeRoomIds.length === 0) {
    await db.runAsync('DELETE FROM local_rooms;');
    return;
  }
  const placeholders = activeRoomIds.map(() => '?').join(', ');
  await db.runAsync(`DELETE FROM local_rooms WHERE id NOT IN (${placeholders});`, [
    ...activeRoomIds,
  ]);
}

export async function enqueueRoomOutboxOp(input: {
  roomId: string;
  operationType: RoomOutboxItem['operationType'];
  idempotencyKey: string;
  payload: Record<string, unknown>;
  baseVersion?: number;
}): Promise<RoomOutboxItem> {
  const db = await getDatabase();
  const id = Crypto.randomUUID();
  const createdAt = nowIso();
  const payloadJson = JSON.stringify(input.payload);
  const baseVersion = input.baseVersion ?? 1;

  await db.runAsync(
    `INSERT OR IGNORE INTO room_sync_outbox (
       id, room_id, operation_type, idempotency_key, payload_json, base_version, retry_count, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', ?);`,
    [id, input.roomId, input.operationType, input.idempotencyKey, payloadJson, baseVersion, createdAt]
  );

  return {
    id,
    roomId: input.roomId,
    operationType: input.operationType,
    idempotencyKey: input.idempotencyKey,
    payloadJson,
    baseVersion,
    retryCount: 0,
    status: 'pending',
    lastError: null,
    createdAt,
  };
}

export async function listPendingRoomOutboxOps(roomId?: string): Promise<RoomOutboxItem[]> {
  const db = await getDatabase();
  const rows = roomId
    ? await db.getAllAsync<{
        id: string;
        room_id: string;
        operation_type: RoomOutboxItem['operationType'];
        idempotency_key: string;
        payload_json: string;
        base_version: number;
        retry_count: number;
        status: RoomOutboxItem['status'];
        last_error: string | null;
        created_at: string;
      }>(
        "SELECT * FROM room_sync_outbox WHERE room_id = ? AND status IN ('pending', 'failed') ORDER BY created_at ASC;",
        [roomId]
      )
    : await db.getAllAsync<{
        id: string;
        room_id: string;
        operation_type: RoomOutboxItem['operationType'];
        idempotency_key: string;
        payload_json: string;
        base_version: number;
        retry_count: number;
        status: RoomOutboxItem['status'];
        last_error: string | null;
        created_at: string;
      }>("SELECT * FROM room_sync_outbox WHERE status IN ('pending', 'failed') ORDER BY created_at ASC;");

  return rows.map((r) => ({
    id: r.id,
    roomId: r.room_id,
    operationType: r.operation_type,
    idempotencyKey: r.idempotency_key,
    payloadJson: r.payload_json,
    baseVersion: r.base_version,
    retryCount: r.retry_count,
    status: r.status,
    lastError: r.last_error,
    createdAt: r.created_at,
  }));
}

export async function markRoomOutboxOpSynced(id: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM room_sync_outbox WHERE id = ?;', [id]);
}

export async function markRoomOutboxOpFailed(
  id: string,
  nextRetryCount: number,
  error: string
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    "UPDATE room_sync_outbox SET status = 'failed', retry_count = ?, last_error = ? WHERE id = ?;",
    [nextRetryCount, error.slice(0, 200), id]
  );
}

/**
 * Links a local library book to a room on this device only.
 * Deleting the room removes ONLY this link row, never the personal book.
 */
export async function linkLocalBookToRoom(
  roomId: string,
  localBookId: string,
  matchedBy: 'fingerprint' | 'manual'
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO local_room_book_links (room_id, local_book_id, matched_by, linked_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(room_id) DO UPDATE SET
       local_book_id = excluded.local_book_id,
       matched_by = excluded.matched_by,
       linked_at = excluded.linked_at;`,
    [roomId, localBookId, matchedBy, nowIso()]
  );
}

export async function removeCachedSharedItem(itemId: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM local_room_shared_items WHERE id = ?;', [itemId]);
}

export async function listCachedRoomStudyCollections(
  roomId: string
): Promise<RoomStudyCollection[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    id: string;
    room_id: string;
    created_by: string;
    title: string;
    collection_type: RoomStudyCollection['collectionType'];
    description: string;
    created_at: string;
    updated_at: string;
  }>(
    'SELECT * FROM local_room_study_collections WHERE room_id = ? ORDER BY collection_type ASC, created_at DESC;',
    [roomId]
  );
  return rows.map((c) => ({
    id: c.id,
    roomId: c.room_id,
    createdBy: c.created_by,
    title: c.title,
    collectionType: c.collection_type,
    description: c.description,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  }));
}

export async function upsertCachedStudyCollection(col: RoomStudyCollection): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO local_room_study_collections (
       id, room_id, created_by, title, collection_type, description, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       collection_type = excluded.collection_type,
       description = excluded.description,
       updated_at = excluded.updated_at;`,
    [
      col.id,
      col.roomId,
      col.createdBy,
      col.title,
      col.collectionType,
      col.description,
      col.createdAt,
      col.updatedAt,
    ]
  );
}

export async function hasCachedSharedItemWithDigest(
  roomId: string,
  sourceDigest: string,
  authorId?: string | null
): Promise<boolean> {
  const db = await getDatabase();
  const row = authorId
    ? await db.getFirstAsync<{ id: string }>(
        'SELECT id FROM local_room_shared_items WHERE room_id = ? AND author_id = ? AND source_digest = ? LIMIT 1;',
        [roomId, authorId, sourceDigest]
      )
    : await db.getFirstAsync<{ id: string }>(
        'SELECT id FROM local_room_shared_items WHERE room_id = ? AND source_digest = ? LIMIT 1;',
        [roomId, sourceDigest]
      );
  return Boolean(row);
}

export async function upsertCachedSharedItem(item: RoomSharedItem): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO local_room_shared_items (
       id, room_id, author_id, author_name, item_type, collection_id,
       title, body, book_title, chapter_label, locator_type, locator_value,
       language, provenance_label, ai_warnings, source_digest,
       version, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       body = excluded.body,
       collection_id = excluded.collection_id,
       provenance_label = excluded.provenance_label,
       ai_warnings = excluded.ai_warnings,
       source_digest = excluded.source_digest,
       version = excluded.version,
       updated_at = excluded.updated_at;`,
    [
      item.id,
      item.roomId,
      item.authorId,
      item.authorName,
      item.itemType,
      item.collectionId,
      item.title,
      item.body,
      item.bookTitle,
      item.chapterLabel,
      item.locatorType,
      item.locatorValue,
      item.language,
      item.provenanceLabel,
      item.aiWarnings,
      item.sourceDigest,
      item.version,
      item.createdAt,
      item.updatedAt,
    ]
  );
}

export async function getLinkedLocalBookId(roomId: string): Promise<string | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ local_book_id: string }>(
    'SELECT local_book_id FROM local_room_book_links WHERE room_id = ? LIMIT 1;',
    [roomId]
  );
  return row?.local_book_id ?? null;
}
