import * as Crypto from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import {
  DEFAULT_READER_PREFERENCES,
  type BookFormat,
  type BookLanguage,
  type BookRecord,
  type BookWithProgress,
  type BookmarkRecord,
  type HighlightColor,
  type HighlightRecord,
  type HighlightRect,
  type LocatorType,
  type NoteRecord,
  type NoteType,
  type ReaderPaperTheme,
  type ReaderPreferences,
  type ReadingProgressRecord,
  type ShelfCategory,
  type UrduScriptPreference,
} from '@/domain/models';
import { getDatabase, GUEST_USER_ID } from './database';

function nowIso(): string {
  return new Date().toISOString();
}

function newId(): string {
  return Crypto.randomUUID();
}

interface BookJoinedRow {
  id: string;
  owner_id: string;
  title: string;
  author: string;
  description: string | null;
  language: BookLanguage;
  format: BookFormat;
  shelf: ShelfCategory;
  edition: string | null;
  total_pages: number | null;
  source_type: 'user_import' | 'physical_entry' | 'public_domain';
  created_at: string;
  updated_at: string;
  local_uri: string | null;
  file_name: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  checksum: string | null;
  file_status: 'ready' | 'indexing' | 'missing' | 'error' | null;
  progress_id: string | null;
  progress_locator_type: LocatorType | null;
  progress_locator_value: string | null;
  progress_chapter_label: string | null;
  progress_percent: number | null;
  progress_updated_at: string | null;
}

function mapBookJoinedRow(row: BookJoinedRow): BookWithProgress {
  const book: BookRecord = {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    author: row.author,
    description: row.description,
    language: row.language,
    format: row.format,
    shelf: row.shelf,
    edition: row.edition,
    totalPages: row.total_pages,
    sourceType: row.source_type,
    localUri: row.local_uri,
    fileName: row.file_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    checksum: row.checksum,
    fileStatus: row.format === 'physical' ? 'metadata_only' : (row.file_status ?? 'ready'),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  const progress: ReadingProgressRecord | null =
    row.progress_id && row.progress_locator_type && row.progress_locator_value !== null && row.progress_updated_at
      ? {
          id: row.progress_id,
          userId: row.owner_id,
          bookId: row.id,
          locatorType: row.progress_locator_type,
          locatorValue: row.progress_locator_value,
          chapterLabel: row.progress_chapter_label,
          progressPercent: row.progress_percent ?? 0,
          updatedAt: row.progress_updated_at,
        }
      : null;

  return { ...book, progress };
}

export interface CreateBookInput {
  title: string;
  author: string;
  description?: string | null;
  language: BookLanguage;
  format: BookFormat;
  shelf: ShelfCategory;
  edition?: string | null;
  totalPages?: number | null;
  sourceType?: 'user_import' | 'physical_entry' | 'public_domain';
  localUri?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  checksum?: string | null;
}

const BOOK_SELECT_SQL = `
  SELECT
    b.id,
    b.owner_id,
    b.title,
    b.author,
    b.description,
    b.language,
    b.format,
    b.shelf,
    b.edition,
    b.total_pages,
    b.source_type,
    b.created_at,
    b.updated_at,
    f.local_uri,
    f.file_name,
    f.mime_type,
    f.size_bytes,
    f.checksum,
    f.status AS file_status,
    p.id AS progress_id,
    p.locator_type AS progress_locator_type,
    p.locator_value AS progress_locator_value,
    p.chapter_label AS progress_chapter_label,
    p.progress_percent,
    p.updated_at AS progress_updated_at
  FROM books b
  LEFT JOIN book_files f ON f.book_id = b.id
  LEFT JOIN reading_progress p ON p.book_id = b.id AND p.user_id = ?
`;

export async function listBooks(
  filter?: { shelf?: ShelfCategory | 'all' | 'physical'; search?: string },
  dbOverride?: SQLiteDatabase
): Promise<BookWithProgress[]> {
  const db = dbOverride ?? (await getDatabase());
  const params: (string | number)[] = [GUEST_USER_ID, GUEST_USER_ID];
  const conditions: string[] = [
    'b.owner_id = ?',
    'b.deleted_at IS NULL',
    "b.source_type != 'room_shared'",
  ];

  if (filter?.shelf === 'physical') {
    conditions.push("b.format = 'physical'");
  } else if (filter?.shelf && filter.shelf !== 'all') {
    conditions.push('b.shelf = ?');
    params.push(filter.shelf);
  }

  if (filter?.search && filter.search.trim().length > 0) {
    const pattern = `%${filter.search.trim()}%`;
    conditions.push('(b.title LIKE ? OR b.author LIKE ?)');
    params.push(pattern, pattern);
  }

  const sql = `
    ${BOOK_SELECT_SQL}
    WHERE ${conditions.join(' AND ')}
    ORDER BY COALESCE(p.updated_at, b.updated_at) DESC
  `;
  const rows = await db.getAllAsync<BookJoinedRow>(sql, params);
  return rows.map(mapBookJoinedRow);
}

export async function getBookById(
  bookId: string,
  dbOverride?: SQLiteDatabase
): Promise<BookWithProgress | null> {
  const db = dbOverride ?? (await getDatabase());
  const row = await db.getFirstAsync<BookJoinedRow>(
    `${BOOK_SELECT_SQL} WHERE b.id = ? AND b.owner_id = ? AND b.deleted_at IS NULL LIMIT 1`,
    [GUEST_USER_ID, bookId, GUEST_USER_ID]
  );
  return row ? mapBookJoinedRow(row) : null;
}

/**
 * Registers or refreshes an isolated reader record (`source_type = 'room_shared'`)
 * for opening a creator's shared book directly inside the existing Reader screen.
 * Keeps personal reading progress/notes/bookmarks private and NEVER touches personal Library books.
 */
export async function upsertSharedRoomReaderBook(input: {
  roomId: string;
  title: string;
  author: string;
  edition?: string | null;
  format: 'pdf' | 'epub';
  language: BookLanguage;
  totalPages?: number | null;
  localUri: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksum?: string | null;
}): Promise<string> {
  const db = await getDatabase();
  const id = `room-shared:${input.roomId}`;
  const fileId = `room-shared-file:${input.roomId}`;
  const now = nowIso();

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO books (
         id, owner_id, title, author, language, format, shelf, edition, total_pages,
         source_type, deleted_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'seerah', ?, ?, 'room_shared', NULL, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         author = excluded.author,
         language = excluded.language,
         format = excluded.format,
         edition = excluded.edition,
         total_pages = excluded.total_pages,
         deleted_at = NULL,
         updated_at = excluded.updated_at;`,
      [
        id,
        GUEST_USER_ID,
        input.title.trim(),
        input.author.trim(),
        input.language,
        input.format,
        input.edition ?? null,
        input.totalPages ?? null,
        now,
        now,
      ]
    );

    await db.runAsync(
      `INSERT INTO book_files (
         id, book_id, owner_id, storage_mode, local_uri, file_name, mime_type,
         size_bytes, checksum, status, created_at, updated_at
       ) VALUES (?, ?, ?, 'local', ?, ?, ?, ?, ?, 'ready', ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         local_uri = excluded.local_uri,
         file_name = excluded.file_name,
         mime_type = excluded.mime_type,
         size_bytes = excluded.size_bytes,
         checksum = excluded.checksum,
         status = 'ready',
         updated_at = excluded.updated_at;`,
      [
        fileId,
        id,
        GUEST_USER_ID,
        input.localUri,
        input.fileName,
        input.mimeType,
        input.sizeBytes,
        input.checksum ?? null,
        now,
        now,
      ]
    );
  });

  return id;
}

export async function getMostRecentBook(
  dbOverride?: SQLiteDatabase
): Promise<BookWithProgress | null> {
  const books = await listBooks(undefined, dbOverride);
  return books[0] ?? null;
}

export async function createBook(
  input: CreateBookInput,
  dbOverride?: SQLiteDatabase
): Promise<BookWithProgress> {
  const db = dbOverride ?? (await getDatabase());
  const bookId = newId();
  const timestamp = nowIso();
  const trimmedTitle = input.title.trim();
  if (!trimmedTitle) {
    throw new Error('Book title is required.');
  }

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO books (
        id, owner_id, title, author, description, language, format, shelf,
        edition, total_pages, source_type, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        bookId,
        GUEST_USER_ID,
        trimmedTitle,
        input.author.trim(),
        input.description?.trim() || null,
        input.language,
        input.format,
        input.shelf,
        input.edition?.trim() || null,
        input.totalPages ?? null,
        input.sourceType ?? (input.format === 'physical' ? 'physical_entry' : 'user_import'),
        timestamp,
        timestamp,
      ]
    );

    if (input.format !== 'physical') {
      await db.runAsync(
        `INSERT INTO book_files (
          id, book_id, owner_id, storage_mode, local_uri, file_name,
          mime_type, size_bytes, checksum, status, created_at, updated_at
        ) VALUES (?, ?, ?, 'local', ?, ?, ?, ?, ?, 'ready', ?, ?)`,
        [
          newId(),
          bookId,
          GUEST_USER_ID,
          input.localUri ?? null,
          input.fileName ?? null,
          input.mimeType ?? null,
          input.sizeBytes ?? null,
          input.checksum ?? null,
          timestamp,
          timestamp,
        ]
      );
    }

    await db.runAsync(
      `INSERT INTO sync_outbox (
        id, user_id, entity_type, entity_id, operation, payload, local_version, retry_count, created_at
      ) VALUES (?, ?, 'book', ?, 'upsert', ?, 1, 0, ?)`,
      [
        newId(),
        GUEST_USER_ID,
        bookId,
        JSON.stringify({ id: bookId, title: trimmedTitle, format: input.format, shelf: input.shelf }),
        timestamp,
      ]
    );
  });

  const created = await getBookById(bookId, db);
  if (!created) {
    throw new Error('Failed to load newly created book.');
  }
  return created;
}

export async function deleteBook(
  bookId: string,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  const timestamp = nowIso();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      'UPDATE books SET deleted_at = ?, updated_at = ? WHERE id = ? AND owner_id = ?',
      [timestamp, timestamp, bookId, GUEST_USER_ID]
    );
    await db.runAsync(
      `INSERT INTO sync_outbox (
        id, user_id, entity_type, entity_id, operation, payload, local_version, retry_count, created_at
      ) VALUES (?, ?, 'book', ?, 'delete', ?, 1, 0, ?)`,
      [newId(), GUEST_USER_ID, bookId, JSON.stringify({ id: bookId }), timestamp]
    );
  });
}

export async function upsertReadingProgress(
  input: {
    bookId: string;
    locatorType: LocatorType;
    locatorValue: string;
    chapterLabel?: string | null;
    progressPercent: number;
  },
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  const timestamp = nowIso();
  const clamped = Math.max(0, Math.min(100, Number.isFinite(input.progressPercent) ? input.progressPercent : 0));

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO reading_progress (
        id, user_id, book_id, locator_type, locator_value, chapter_label, progress_percent, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, book_id) DO UPDATE SET
        locator_type = excluded.locator_type,
        locator_value = excluded.locator_value,
        chapter_label = excluded.chapter_label,
        progress_percent = excluded.progress_percent,
        updated_at = excluded.updated_at`,
      [
        newId(),
        GUEST_USER_ID,
        input.bookId,
        input.locatorType,
        input.locatorValue,
        input.chapterLabel ?? null,
        clamped,
        timestamp,
      ]
    );

    await db.runAsync('UPDATE books SET updated_at = ? WHERE id = ? AND owner_id = ?', [
      timestamp,
      input.bookId,
      GUEST_USER_ID,
    ]);
  });
}

interface BookmarkRow {
  id: string;
  user_id: string;
  book_id: string;
  locator_type: LocatorType;
  locator_value: string;
  label: string;
  visibility: 'private';
  created_at: string;
  updated_at: string;
}

export async function listBookmarks(
  bookId: string,
  dbOverride?: SQLiteDatabase
): Promise<BookmarkRecord[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = await db.getAllAsync<BookmarkRow>(
    'SELECT * FROM bookmarks WHERE user_id = ? AND book_id = ? ORDER BY created_at DESC',
    [GUEST_USER_ID, bookId]
  );
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    bookId: r.book_id,
    locatorType: r.locator_type,
    locatorValue: r.locator_value,
    label: r.label,
    visibility: 'private',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function addBookmark(
  input: { bookId: string; locatorType: LocatorType; locatorValue: string; label: string },
  dbOverride?: SQLiteDatabase
): Promise<BookmarkRecord> {
  const db = dbOverride ?? (await getDatabase());
  const id = newId();
  const timestamp = nowIso();
  await db.runAsync(
    `INSERT INTO bookmarks (
      id, user_id, book_id, locator_type, locator_value, label, visibility, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'private', ?, ?)`,
    [id, GUEST_USER_ID, input.bookId, input.locatorType, input.locatorValue, input.label.trim(), timestamp, timestamp]
  );
  return {
    id,
    userId: GUEST_USER_ID,
    bookId: input.bookId,
    locatorType: input.locatorType,
    locatorValue: input.locatorValue,
    label: input.label.trim(),
    visibility: 'private',
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export async function removeBookmark(
  bookmarkId: string,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync('DELETE FROM bookmarks WHERE id = ? AND user_id = ?', [
    bookmarkId,
    GUEST_USER_ID,
  ]);
}

interface HighlightRow {
  id: string;
  user_id: string;
  book_id: string;
  selected_text: string;
  locator_type: LocatorType;
  locator_value: string;
  chapter_label: string | null;
  color: HighlightColor;
  rects_json?: string | null;
  visibility: 'private';
  created_at: string;
  updated_at: string;
}

function parseHighlightRects(raw: string | null | undefined): HighlightRect[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const valid: HighlightRect[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const x = Number(r.x);
      const y = Number(r.y);
      const w = Number(r.w);
      const h = Number(r.h);
      if (
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        Number.isFinite(w) &&
        Number.isFinite(h) &&
        w > 0 &&
        h > 0 &&
        x >= -0.05 &&
        y >= -0.05 &&
        x <= 1.05 &&
        y <= 1.05
      ) {
        valid.push({
          x: Math.max(0, Math.min(1, x)),
          y: Math.max(0, Math.min(1, y)),
          w: Math.max(0, Math.min(1, w)),
          h: Math.max(0, Math.min(1, h)),
        });
      }
      if (valid.length >= 120) break;
    }
    return valid.length > 0 ? valid : null;
  } catch {
    return null;
  }
}

export async function listHighlights(
  bookId: string,
  dbOverride?: SQLiteDatabase
): Promise<HighlightRecord[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = await db.getAllAsync<HighlightRow>(
    'SELECT * FROM highlights WHERE user_id = ? AND book_id = ? ORDER BY created_at DESC',
    [GUEST_USER_ID, bookId]
  );
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    bookId: r.book_id,
    selectedText: r.selected_text,
    locatorType: r.locator_type,
    locatorValue: r.locator_value,
    chapterLabel: r.chapter_label,
    color: r.color,
    rects: parseHighlightRects(r.rects_json),
    visibility: 'private',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function addHighlight(
  input: {
    bookId: string;
    selectedText: string;
    locatorType: LocatorType;
    locatorValue: string;
    chapterLabel?: string | null;
    color?: HighlightColor;
    rects?: HighlightRect[] | null;
  },
  dbOverride?: SQLiteDatabase
): Promise<HighlightRecord> {
  const db = dbOverride ?? (await getDatabase());
  const id = newId();
  const timestamp = nowIso();
  const text = input.selectedText.trim();
  const color = input.color ?? 'brass';
  const normalizedRects =
    input.rects && input.rects.length > 0 ? input.rects.slice(0, 120) : null;
  const rectsJson = normalizedRects ? JSON.stringify(normalizedRects) : null;
  await db.runAsync(
    `INSERT INTO highlights (
      id, user_id, book_id, selected_text, locator_type, locator_value,
      chapter_label, color, rects_json, visibility, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', ?, ?)`,
    [
      id,
      GUEST_USER_ID,
      input.bookId,
      text,
      input.locatorType,
      input.locatorValue,
      input.chapterLabel ?? null,
      color,
      rectsJson,
      timestamp,
      timestamp,
    ]
  );
  return {
    id,
    userId: GUEST_USER_ID,
    bookId: input.bookId,
    selectedText: text,
    locatorType: input.locatorType,
    locatorValue: input.locatorValue,
    chapterLabel: input.chapterLabel ?? null,
    color,
    rects: normalizedRects,
    visibility: 'private',
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export async function removeHighlight(
  highlightId: string,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync('DELETE FROM highlights WHERE id = ? AND user_id = ?', [
    highlightId,
    GUEST_USER_ID,
  ]);
}

interface NoteRow {
  id: string;
  owner_id: string;
  book_id: string | null;
  title: string;
  body: string;
  note_type: NoteType;
  visibility: 'private';
  locator_type: LocatorType | null;
  locator_value: string | null;
  chapter_label: string | null;
  created_at: string;
  updated_at: string;
}

export async function listNotes(
  bookId?: string,
  dbOverride?: SQLiteDatabase
): Promise<NoteRecord[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = bookId
    ? await db.getAllAsync<NoteRow>(
        'SELECT * FROM notes WHERE owner_id = ? AND book_id = ? ORDER BY created_at DESC',
        [GUEST_USER_ID, bookId]
      )
    : await db.getAllAsync<NoteRow>(
        'SELECT * FROM notes WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50',
        [GUEST_USER_ID]
      );

  return rows.map((r) => ({
    id: r.id,
    ownerId: r.owner_id,
    bookId: r.book_id,
    title: r.title,
    body: r.body,
    noteType: r.note_type,
    visibility: 'private',
    locatorType: r.locator_type,
    locatorValue: r.locator_value,
    chapterLabel: r.chapter_label,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function addNote(
  input: {
    bookId: string | null;
    title: string;
    body: string;
    noteType?: NoteType;
    locatorType?: LocatorType | null;
    locatorValue?: string | null;
    chapterLabel?: string | null;
  },
  dbOverride?: SQLiteDatabase
): Promise<NoteRecord> {
  const db = dbOverride ?? (await getDatabase());
  const id = newId();
  const timestamp = nowIso();
  const body = input.body.trim();
  if (!body) {
    throw new Error('Note text cannot be empty.');
  }
  const title = input.title.trim();
  const noteType = input.noteType ?? 'personal';
  await db.runAsync(
    `INSERT INTO notes (
      id, owner_id, book_id, title, body, note_type, visibility,
      locator_type, locator_value, chapter_label, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'private', ?, ?, ?, ?, ?)`,
    [
      id,
      GUEST_USER_ID,
      input.bookId,
      title,
      body,
      noteType,
      input.locatorType ?? null,
      input.locatorValue ?? null,
      input.chapterLabel ?? null,
      timestamp,
      timestamp,
    ]
  );
  return {
    id,
    ownerId: GUEST_USER_ID,
    bookId: input.bookId,
    title,
    body,
    noteType,
    visibility: 'private',
    locatorType: input.locatorType ?? null,
    locatorValue: input.locatorValue ?? null,
    chapterLabel: input.chapterLabel ?? null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export async function removeNote(
  noteId: string,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync('DELETE FROM notes WHERE id = ? AND owner_id = ?', [
    noteId,
    GUEST_USER_ID,
  ]);
}

export async function listNotesPrioritizingBook(
  currentBookId?: string | null,
  dbOverride?: SQLiteDatabase
): Promise<NoteRecord[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = currentBookId
    ? await db.getAllAsync<NoteRow>(
        `SELECT * FROM notes
         WHERE owner_id = ?
         ORDER BY CASE WHEN book_id = ? THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 100`,
        [GUEST_USER_ID, currentBookId]
      )
    : await db.getAllAsync<NoteRow>(
        'SELECT * FROM notes WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100',
        [GUEST_USER_ID]
      );

  return rows.map((r) => ({
    id: r.id,
    ownerId: r.owner_id,
    bookId: r.book_id,
    title: r.title,
    body: r.body,
    noteType: r.note_type,
    visibility: 'private',
    locatorType: r.locator_type,
    locatorValue: r.locator_value,
    chapterLabel: r.chapter_label,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function updateNote(
  input: {
    noteId: string;
    title?: string;
    body: string;
  },
  dbOverride?: SQLiteDatabase
): Promise<NoteRecord> {
  const db = dbOverride ?? (await getDatabase());
  const trimmedBody = input.body.trim();
  if (!trimmedBody) {
    throw new Error('Note text cannot be empty.');
  }
  const existing = await db.getFirstAsync<NoteRow>(
    'SELECT * FROM notes WHERE id = ? AND owner_id = ?',
    [input.noteId, GUEST_USER_ID]
  );
  if (!existing) {
    throw new Error('Note not found.');
  }
  const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
  const timestamp = nowIso();
  await db.runAsync(
    `UPDATE notes
     SET title = ?, body = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`,
    [nextTitle, trimmedBody, timestamp, input.noteId, GUEST_USER_ID]
  );
  return {
    id: existing.id,
    ownerId: existing.owner_id,
    bookId: existing.book_id,
    title: nextTitle,
    body: trimmedBody,
    noteType: existing.note_type,
    visibility: 'private',
    locatorType: existing.locator_type,
    locatorValue: existing.locator_value,
    chapterLabel: existing.chapter_label,
    createdAt: existing.created_at,
    updatedAt: timestamp,
  };
}

/**
 * Appends new content to an existing note without overwriting prior text.
 */
export async function appendToNote(
  input: {
    noteId: string;
    addition: string;
  },
  dbOverride?: SQLiteDatabase
): Promise<NoteRecord> {
  const db = dbOverride ?? (await getDatabase());
  const cleanAddition = input.addition.trim();
  if (!cleanAddition) {
    throw new Error('Cannot append empty content to note.');
  }
  const existing = await db.getFirstAsync<NoteRow>(
    'SELECT * FROM notes WHERE id = ? AND owner_id = ?',
    [input.noteId, GUEST_USER_ID]
  );
  if (!existing) {
    throw new Error('Selected note could not be found.');
  }
  const merged = existing.body.trim()
    ? `${existing.body.trimEnd()}\n\n---\n\n${cleanAddition}`
    : cleanAddition;
  return updateNote({ noteId: input.noteId, body: merged }, db);
}

export async function loadReaderPreferences(
  dbOverride?: SQLiteDatabase
): Promise<ReaderPreferences> {
  const db = dbOverride ?? (await getDatabase());
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM app_preferences WHERE key = 'reader_preferences'"
  );
  if (!row) {
    return DEFAULT_READER_PREFERENCES;
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<ReaderPreferences>;
    const urduScript: UrduScriptPreference =
      parsed.urduScript === 'naskh' ? 'naskh' : 'nastaliq';
    const paperTheme: ReaderPaperTheme =
      parsed.paperTheme === 'sepia' || parsed.paperTheme === 'dark' ? parsed.paperTheme : 'canvas';
    const fontSize =
      typeof parsed.fontSize === 'number' && parsed.fontSize >= 13 && parsed.fontSize <= 28
        ? parsed.fontSize
        : DEFAULT_READER_PREFERENCES.fontSize;
    const lineHeightMultiplier =
      typeof parsed.lineHeightMultiplier === 'number' &&
      parsed.lineHeightMultiplier >= 1.3 &&
      parsed.lineHeightMultiplier <= 2.4
        ? parsed.lineHeightMultiplier
        : DEFAULT_READER_PREFERENCES.lineHeightMultiplier;
    const libraryView = parsed.libraryView === 'grid' ? 'grid' : 'list';
    return { urduScript, paperTheme, fontSize, lineHeightMultiplier, libraryView };
  } catch {
    return DEFAULT_READER_PREFERENCES;
  }
}

export async function saveReaderPreferences(
  prefs: ReaderPreferences,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync(
    `INSERT INTO app_preferences (key, value, updated_at)
     VALUES ('reader_preferences', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [JSON.stringify(prefs), nowIso()]
  );
}

/**
 * Persists opt-in diagnostics/crash-reporting consent (strictly OFF by default).
 */
export async function loadTelemetryOptIn(dbOverride?: SQLiteDatabase): Promise<boolean> {
  const db = dbOverride ?? (await getDatabase());
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM app_preferences WHERE key = 'telemetry_opt_in'"
  );
  return row?.value === 'true';
}

export async function saveTelemetryOptIn(
  enabled: boolean,
  dbOverride?: SQLiteDatabase
): Promise<void> {
  const db = dbOverride ?? (await getDatabase());
  await db.runAsync(
    `INSERT INTO app_preferences (key, value, updated_at)
     VALUES ('telemetry_opt_in', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [enabled ? 'true' : 'false', nowIso()]
  );
}

export interface ReadingSessionRecord {
  id: string;
  userId: string;
  bookId: string;
  startedAt: string;
  endedAt: string | null;
  startLocator: string | null;
  endLocator: string | null;
}

export async function recordReadingSession(
  input: {
    bookId: string;
    startLocator: string;
    endLocator?: string | null;
    endedAt?: string | null;
  },
  dbOverride?: SQLiteDatabase
): Promise<ReadingSessionRecord> {
  const db = dbOverride ?? (await getDatabase());
  const id = newId();
  const startedAt = nowIso();
  const endedAt = input.endedAt ?? startedAt;
  const endLocator = input.endLocator ?? input.startLocator;

  await db.runAsync(
    `INSERT INTO reading_sessions (id, user_id, book_id, started_at, ended_at, start_locator, end_locator)
     VALUES (?, ?, ?, ?, ?, ?, ?);`,
    [id, GUEST_USER_ID, input.bookId, startedAt, endedAt, input.startLocator, endLocator]
  );

  return {
    id,
    userId: GUEST_USER_ID,
    bookId: input.bookId,
    startedAt,
    endedAt,
    startLocator: input.startLocator,
    endLocator,
  };
}

export async function listReadingSessions(
  bookId: string,
  limit = 15,
  dbOverride?: SQLiteDatabase
): Promise<ReadingSessionRecord[]> {
  const db = dbOverride ?? (await getDatabase());
  const rows = await db.getAllAsync<{
    id: string;
    user_id: string;
    book_id: string;
    started_at: string;
    ended_at: string | null;
    start_locator: string | null;
    end_locator: string | null;
  }>(
    `SELECT id, user_id, book_id, started_at, ended_at, start_locator, end_locator
     FROM reading_sessions
     WHERE user_id = ? AND book_id = ?
     ORDER BY started_at DESC
     LIMIT ?;`,
    [GUEST_USER_ID, bookId, limit]
  );

  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    bookId: r.book_id,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    startLocator: r.start_locator,
    endLocator: r.end_locator,
  }));
}
