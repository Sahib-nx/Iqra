export const LOCAL_SCHEMA_VERSION = 11;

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
  {
    version: 2,
    sql: `
      CREATE TABLE IF NOT EXISTS user_provider_settings (
        owner_id TEXT PRIMARY KEY NOT NULL,
        gemini_enabled INTEGER NOT NULL DEFAULT 1,
        nvidia_enabled INTEGER NOT NULL DEFAULT 0,
        allow_fallback_on_invalid_key INTEGER NOT NULL DEFAULT 0,
        gemini_model TEXT NOT NULL,
        nvidia_model TEXT NOT NULL,
        default_language TEXT NOT NULL DEFAULT 'en' CHECK (default_language IN ('en', 'ur')),
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_conversations (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        book_id TEXT REFERENCES books(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        context_summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_messages (
        id TEXT PRIMARY KEY NOT NULL,
        conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
        owner_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        provider TEXT CHECK (provider IS NULL OR provider IN ('gemini', 'nvidia')),
        model TEXT,
        task_type TEXT NOT NULL DEFAULT 'explain_selection' CHECK (task_type IN ('explain_selection', 'reading_followup')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_explanations (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        book_title TEXT NOT NULL,
        book_edition TEXT,
        chapter_label TEXT,
        locator_type TEXT NOT NULL CHECK (locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        locator_value TEXT NOT NULL,
        selected_text TEXT NOT NULL,
        explanation_json TEXT NOT NULL,
        language TEXT NOT NULL CHECK (language IN ('en', 'ur')),
        provider TEXT NOT NULL CHECK (provider IN ('gemini', 'nvidia')),
        model TEXT NOT NULL,
        visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility = 'private'),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_response_cache (
        cache_key TEXT PRIMARY KEY NOT NULL,
        provider TEXT NOT NULL CHECK (provider IN ('gemini', 'nvidia')),
        model TEXT NOT NULL,
        prompt_version TEXT NOT NULL,
        language TEXT NOT NULL CHECK (language IN ('en', 'ur')),
        detail_level TEXT NOT NULL CHECK (detail_level IN ('shorter', 'simple', 'more_detail', 'example')),
        explanation_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS ai_conversations_book_idx ON ai_conversations(owner_id, book_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS ai_messages_conversation_created_idx ON ai_messages(conversation_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS saved_explanations_book_idx ON saved_explanations(owner_id, book_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS ai_cache_expires_idx ON ai_response_cache(expires_at ASC);
    `,
  },
  {
    version: 3,
    sql: `
      CREATE TABLE IF NOT EXISTS voice_transcripts (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        book_id TEXT REFERENCES books(id) ON DELETE CASCADE,
        locator_type TEXT CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        locator_value TEXT,
        spoken_language TEXT NOT NULL CHECK (spoken_language IN ('ur', 'en', 'auto')),
        output_script TEXT NOT NULL CHECK (output_script IN ('urdu_script', 'roman_urdu')),
        raw_transcript TEXT NOT NULL,
        edited_transcript TEXT,
        punctuated_transcript TEXT,
        translated_text TEXT,
        translation_direction TEXT CHECK (translation_direction IS NULL OR translation_direction IN ('ur_to_en', 'en_to_ur')),
        asr_provider TEXT NOT NULL CHECK (asr_provider IN ('gemini')),
        asr_model TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS voice_transcripts_owner_created_idx ON voice_transcripts(owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS voice_transcripts_book_idx ON voice_transcripts(owner_id, book_id, created_at DESC);
    `,
  },
  {
    version: 4,
    sql: `
      CREATE TABLE IF NOT EXISTS local_rooms (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        owner_id TEXT NOT NULL,
        book_title TEXT NOT NULL DEFAULT '',
        book_author TEXT NOT NULL DEFAULT '',
        book_edition TEXT,
        book_format TEXT NOT NULL DEFAULT 'physical' CHECK (book_format IN ('pdf', 'epub', 'physical')),
        shared_locator_type TEXT NOT NULL DEFAULT 'physical_page' CHECK (shared_locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        shared_locator_value TEXT NOT NULL DEFAULT '1',
        shared_chapter_label TEXT,
        shared_progress_percent REAL NOT NULL DEFAULT 0,
        location_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_room_members (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL REFERENCES local_rooms(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        display_name TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
        status TEXT NOT NULL CHECK (status IN ('active', 'left', 'revoked')),
        joined_at TEXT NOT NULL,
        revoked_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_room_shared_items (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL REFERENCES local_rooms(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL DEFAULT '',
        item_type TEXT NOT NULL CHECK (item_type IN ('note', 'ai_explanation')),
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        book_title TEXT,
        chapter_label TEXT,
        locator_type TEXT,
        locator_value TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_room_recaps (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL REFERENCES local_rooms(id) ON DELETE CASCADE,
        created_by TEXT NOT NULL,
        reading_range TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL,
        shared_questions TEXT NOT NULL DEFAULT '',
        next_reading_point TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS room_sync_outbox (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL,
        operation_type TEXT NOT NULL CHECK (operation_type IN ('update_location', 'share_item', 'create_recap')),
        idempotency_key TEXT UNIQUE NOT NULL,
        payload_json TEXT NOT NULL,
        base_version INTEGER NOT NULL DEFAULT 1,
        retry_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'syncing', 'failed')),
        last_error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS local_room_members_room_idx ON local_room_members(room_id, status);
      CREATE INDEX IF NOT EXISTS local_room_shared_items_room_idx ON local_room_shared_items(room_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS local_room_recaps_room_idx ON local_room_recaps(room_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS room_sync_outbox_status_idx ON room_sync_outbox(status, created_at ASC);
    `,
  },
  {
    version: 5,
    sql: `
      ALTER TABLE local_rooms ADD COLUMN book_fingerprint TEXT;
      ALTER TABLE local_rooms ADD COLUMN book_language TEXT NOT NULL DEFAULT 'en';
      ALTER TABLE local_rooms ADD COLUMN book_total_pages INTEGER;

      ALTER TABLE local_room_recaps ADD COLUMN key_takeaways TEXT NOT NULL DEFAULT '';
      ALTER TABLE local_room_recaps ADD COLUMN approved_voice_transcript TEXT;
      ALTER TABLE local_room_recaps ADD COLUMN raw_voice_transcript TEXT;
      ALTER TABLE local_room_recaps ADD COLUMN ai_generated INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE local_room_recaps ADD COLUMN ai_model TEXT;
      ALTER TABLE local_room_recaps ADD COLUMN ai_warnings TEXT;

      CREATE TABLE IF NOT EXISTS local_room_book_links (
        room_id TEXT PRIMARY KEY NOT NULL REFERENCES local_rooms(id) ON DELETE CASCADE,
        local_book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        matched_by TEXT NOT NULL CHECK (matched_by IN ('fingerprint', 'manual')),
        linked_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 6,
    sql: `
      CREATE TABLE IF NOT EXISTS knowledge_items (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('explanation', 'note', 'reflection', 'recap', 'term', 'reference')),
        source_id TEXT,
        book_id TEXT,
        book_title TEXT,
        chapter_label TEXT,
        locator_type TEXT CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        locator_value TEXT,
        room_id TEXT,
        room_name TEXT,
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        topic_tags_json TEXT NOT NULL DEFAULT '[]',
        language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur', 'ar', 'mixed')),
        provenance_label TEXT NOT NULL DEFAULT 'PERSONAL NOTE',
        searchable_text TEXT NOT NULL DEFAULT '',
        visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility = 'private'),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        synced_at TEXT
      );

      CREATE TABLE IF NOT EXISTS learning_recaps (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        room_id TEXT,
        book_id TEXT,
        book_title TEXT,
        chapter_label TEXT,
        locator_type TEXT CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        locator_value TEXT,
        title TEXT NOT NULL DEFAULT '',
        what_happened TEXT NOT NULL DEFAULT '',
        what_we_learned TEXT NOT NULL DEFAULT '',
        nasiha TEXT NOT NULL DEFAULT '',
        practical_actions TEXT NOT NULL DEFAULT '',
        questions_to_investigate TEXT NOT NULL DEFAULT '',
        our_reflections TEXT NOT NULL DEFAULT '',
        approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('draft', 'approved')),
        ai_generated INTEGER NOT NULL DEFAULT 0,
        ai_model TEXT,
        ai_warnings TEXT,
        language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur', 'ar', 'mixed')),
        visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility = 'private'),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS flashcards (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        source_type TEXT,
        source_id TEXT,
        book_id TEXT,
        book_title TEXT,
        chapter_label TEXT,
        locator_type TEXT CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        locator_value TEXT,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        card_type TEXT NOT NULL DEFAULT 'flashcard' CHECK (card_type IN ('flashcard', 'comprehension')),
        provenance_label TEXT NOT NULL DEFAULT 'USER APPROVED',
        difficulty TEXT NOT NULL DEFAULT 'good' CHECK (difficulty IN ('again', 'hard', 'good', 'easy')),
        reps INTEGER NOT NULL DEFAULT 0,
        lapses INTEGER NOT NULL DEFAULT 0,
        ease_factor REAL NOT NULL DEFAULT 2.5,
        interval_days INTEGER NOT NULL DEFAULT 0,
        next_review_at TEXT NOT NULL,
        last_reviewed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vault_sync_outbox (
        id TEXT PRIMARY KEY NOT NULL,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('knowledge_item', 'learning_recap', 'flashcard')),
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
        idempotency_key TEXT UNIQUE NOT NULL,
        payload_json TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'failed')),
        last_error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS knowledge_items_owner_updated_idx ON knowledge_items(owner_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS knowledge_items_source_idx ON knowledge_items(owner_id, source_type);
      CREATE INDEX IF NOT EXISTS learning_recaps_owner_updated_idx ON learning_recaps(owner_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS flashcards_due_idx ON flashcards(owner_id, next_review_at ASC);
      CREATE INDEX IF NOT EXISTS vault_outbox_status_idx ON vault_sync_outbox(status, created_at ASC);
    `,
  },
  {
    version: 7,
    sql: `
      CREATE TABLE IF NOT EXISTS local_room_study_collections (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL REFERENCES local_rooms(id) ON DELETE CASCADE,
        created_by TEXT NOT NULL,
        title TEXT NOT NULL,
        collection_type TEXT NOT NULL DEFAULT 'topic' CHECK (collection_type IN ('chapter', 'session', 'topic')),
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS local_room_shared_items_v7 (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL REFERENCES local_rooms(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL DEFAULT '',
        item_type TEXT NOT NULL CHECK (item_type IN (
          'note',
          'ai_explanation',
          'reflection',
          'what_we_learned',
          'term',
          'reference',
          'flashcard_deck',
          'comprehension_set'
        )),
        collection_id TEXT,
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL,
        book_title TEXT,
        chapter_label TEXT,
        locator_type TEXT,
        locator_value TEXT,
        language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur', 'ar', 'mixed')),
        provenance_label TEXT NOT NULL DEFAULT 'SHARED NOTE',
        ai_warnings TEXT,
        source_digest TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      INSERT INTO local_room_shared_items_v7 (
        id, room_id, author_id, author_name, item_type, collection_id,
        title, body, book_title, chapter_label, locator_type, locator_value,
        language, provenance_label, ai_warnings, source_digest,
        version, created_at, updated_at
      )
      SELECT
        id, room_id, author_id, author_name, item_type, NULL,
        title, body, book_title, chapter_label, locator_type, locator_value,
        'en',
        CASE WHEN item_type = 'ai_explanation' THEN 'SHARED AI EXPLANATION' ELSE 'SHARED NOTE' END,
        NULL, NULL,
        version, created_at, updated_at
      FROM local_room_shared_items;

      DROP TABLE local_room_shared_items;
      ALTER TABLE local_room_shared_items_v7 RENAME TO local_room_shared_items;

      CREATE TABLE IF NOT EXISTS room_sync_outbox_v7 (
        id TEXT PRIMARY KEY NOT NULL,
        room_id TEXT NOT NULL,
        operation_type TEXT NOT NULL CHECK (operation_type IN (
          'update_location',
          'share_item',
          'unshare_item',
          'create_collection',
          'create_recap'
        )),
        idempotency_key TEXT UNIQUE NOT NULL,
        payload_json TEXT NOT NULL,
        base_version INTEGER NOT NULL DEFAULT 1,
        retry_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'syncing', 'failed')),
        last_error TEXT,
        created_at TEXT NOT NULL
      );

      INSERT INTO room_sync_outbox_v7 (
        id, room_id, operation_type, idempotency_key, payload_json,
        base_version, retry_count, status, last_error, created_at
      )
      SELECT
        id, room_id, operation_type, idempotency_key, payload_json,
        base_version, retry_count, status, last_error, created_at
      FROM room_sync_outbox;

      DROP TABLE room_sync_outbox;
      ALTER TABLE room_sync_outbox_v7 RENAME TO room_sync_outbox;

      CREATE INDEX IF NOT EXISTS local_room_study_collections_room_idx ON local_room_study_collections(room_id, collection_type, created_at DESC);
      CREATE INDEX IF NOT EXISTS local_room_shared_items_room_idx ON local_room_shared_items(room_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS local_room_shared_items_collection_idx ON local_room_shared_items(room_id, collection_id);
      CREATE INDEX IF NOT EXISTS room_sync_outbox_status_idx ON room_sync_outbox(status, created_at ASC);
    `,
  },
  {
    version: 8,
    sql: `
      CREATE TABLE IF NOT EXISTS history_entries (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        entry_type TEXT NOT NULL CHECK (entry_type IN ('event', 'person', 'place')),
        period_key TEXT NOT NULL CHECK (period_key IN ('pre_prophethood', 'makkan', 'madinan', 'later_history')),
        sort_order INTEGER NOT NULL DEFAULT 100,
        title TEXT NOT NULL,
        title_ur TEXT,
        date_label TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        summary_ur TEXT,
        confidence TEXT NOT NULL DEFAULT 'user_notes' CHECK (confidence IN (
          'established_event',
          'approximate_date',
          'disputed_details',
          'user_notes'
        )),
        sources_json TEXT NOT NULL DEFAULT '[]',
        conflicting_reports_json TEXT NOT NULL DEFAULT '[]',
        related_people_json TEXT NOT NULL DEFAULT '[]',
        related_places_json TEXT NOT NULL DEFAULT '[]',
        linked_book_id TEXT,
        linked_vault_item_id TEXT,
        language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur', 'ar', 'mixed')),
        is_curated INTEGER NOT NULL DEFAULT 0,
        visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility = 'private'),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS history_entries_owner_order_idx ON history_entries(owner_id, sort_order ASC, created_at ASC);
      CREATE INDEX IF NOT EXISTS history_entries_period_idx ON history_entries(owner_id, period_key);
      CREATE INDEX IF NOT EXISTS history_entries_type_idx ON history_entries(owner_id, entry_type);
      CREATE INDEX IF NOT EXISTS reading_sessions_user_book_idx ON reading_sessions(user_id, book_id, started_at DESC);
    `,
  },
  {
    version: 9,
    sql: `
      ALTER TABLE ai_conversations ADD COLUMN mode TEXT NOT NULL DEFAULT 'ocr_persistent';
      ALTER TABLE ai_conversations ADD COLUMN last_page_label TEXT;
      ALTER TABLE ai_conversations ADD COLUMN last_locator_value TEXT;

      ALTER TABLE ai_messages ADD COLUMN page_label TEXT;
      ALTER TABLE ai_messages ADD COLUMN locator_value TEXT;
      ALTER TABLE ai_messages ADD COLUMN source_excerpt TEXT;

      CREATE INDEX IF NOT EXISTS ai_conversations_book_mode_idx
        ON ai_conversations(owner_id, book_id, mode, updated_at DESC);

      CREATE TABLE IF NOT EXISTS voice_transcripts_v9 (
        id TEXT PRIMARY KEY NOT NULL,
        owner_id TEXT NOT NULL,
        book_id TEXT REFERENCES books(id) ON DELETE CASCADE,
        locator_type TEXT CHECK (locator_type IS NULL OR locator_type IN ('pdf_page', 'epub_cfi', 'physical_page')),
        locator_value TEXT,
        spoken_language TEXT NOT NULL CHECK (spoken_language IN ('ur', 'en', 'ar', 'auto')),
        output_script TEXT NOT NULL CHECK (output_script IN ('urdu_script', 'roman_urdu')),
        raw_transcript TEXT NOT NULL,
        edited_transcript TEXT,
        punctuated_transcript TEXT,
        translated_text TEXT,
        translation_direction TEXT CHECK (translation_direction IS NULL OR translation_direction IN ('ur_to_en', 'en_to_ur', 'to_en', 'to_ur', 'to_ar')),
        asr_provider TEXT NOT NULL CHECK (asr_provider IN ('gemini')),
        asr_model TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      INSERT INTO voice_transcripts_v9 (
        id, owner_id, book_id, locator_type, locator_value, spoken_language,
        output_script, raw_transcript, edited_transcript, punctuated_transcript,
        translated_text, translation_direction, asr_provider, asr_model,
        created_at, updated_at
      )
      SELECT
        id, owner_id, book_id, locator_type, locator_value, spoken_language,
        output_script, raw_transcript, edited_transcript, punctuated_transcript,
        translated_text, translation_direction, asr_provider, asr_model,
        created_at, updated_at
      FROM voice_transcripts;

      DROP TABLE voice_transcripts;
      ALTER TABLE voice_transcripts_v9 RENAME TO voice_transcripts;

      CREATE INDEX IF NOT EXISTS voice_transcripts_owner_created_idx ON voice_transcripts(owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS voice_transcripts_book_idx ON voice_transcripts(owner_id, book_id, created_at DESC);
    `,
  },
  {
    version: 10,
    sql: `
      -- Scope AI explanation cache entries to the signed-in account (or 'local-guest').
      -- Legacy entries default to 'local-guest' so they can never be served to a signed-in user.
      ALTER TABLE ai_response_cache ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local-guest';
      CREATE INDEX IF NOT EXISTS ai_cache_owner_idx ON ai_response_cache(owner_id);
    `,
  },
  {
    version: 11,
    sql: `
      -- Store normalized [0, 1] page-relative highlight coordinates for exact PDF rendering
      -- across zoom levels, tablet widths, pane resizes, and orientation changes.
      ALTER TABLE highlights ADD COLUMN rects_json TEXT;
    `,
  },
];
