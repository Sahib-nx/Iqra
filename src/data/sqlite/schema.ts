export const LOCAL_SCHEMA_VERSION = 1;

export interface LocalMigration {
  version: number;
  sql: string;
}

/**
 * Versioned local-first SQLite migrations for Phase 1.
 * Mirrors the Phase 1 Supabase logical schema so guest records can migrate
 * cleanly once remote sync is configured in a later approved step.
 */
export const LOCAL_MIGRATIONS: readonly LocalMigration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS books (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        title TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        description TEXT,
        language TEXT NOT NULL DEFAULT 'en',
        format TEXT NOT NULL CHECK (format IN ('pdf', 'epub', 'physical')),
        shelf TEXT NOT NULL DEFAULT 'seerah',
        edition TEXT,
        total_pages INTEGER,
        source_type TEXT NOT NULL DEFAULT 'user_import',
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS book_files (
        id TEXT PRIMARY KEY NOT NULL,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        owner_id TEXT NOT NULL,
        storage_mode TEXT NOT NULL DEFAULT 'local',
        local_uri TEXT,
        file_name TEXT,
        mime_type TEXT,
        size_bytes INTEGER,
        checksum TEXT,
        status TEXT NOT NULL DEFAULT 'ready',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reading_progress (
        id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        locator_type TEXT NOT NULL CHECK (locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        locator_value TEXT NOT NULL,
        chapter_label TEXT,
        progress_percent REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        UNIQUE (user_id, book_id)
      );

      CREATE TABLE IF NOT EXISTS bookmarks (
        id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        locator_type TEXT NOT NULL CHECK (locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        locator_value TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        visibility TEXT NOT NULL DEFAULT 'private',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS highlights (
        id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        selected_text TEXT NOT NULL,
        locator_type TEXT NOT NULL CHECK (locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        locator_value TEXT NOT NULL,
        chapter_label TEXT,
        color TEXT NOT NULL DEFAULT 'brass',
        visibility TEXT NOT NULL DEFAULT 'private',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        book_id TEXT REFERENCES books(id) ON DELETE CASCADE,
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        note_type TEXT NOT NULL DEFAULT 'personal',
        visibility TEXT NOT NULL DEFAULT 'private',
        locator_type TEXT,
        locator_value TEXT,
        chapter_label TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reading_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        start_locator TEXT,
        end_locator TEXT
      );

      CREATE TABLE IF NOT EXISTS app_preferences (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_outbox (
        id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
        payload TEXT NOT NULL,
        local_version INTEGER NOT NULL DEFAULT 1,
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS books_owner_updated_idx ON books(owner_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS book_files_book_idx ON book_files(book_id);
      CREATE INDEX IF NOT EXISTS progress_user_updated_idx ON reading_progress(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS bookmarks_user_book_idx ON bookmarks(user_id, book_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS highlights_user_book_idx ON highlights(user_id, book_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS notes_owner_created_idx ON notes(owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS outbox_created_idx ON sync_outbox(created_at ASC);
    `,
  },
];
