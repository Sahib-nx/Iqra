import { File, Paths } from 'expo-file-system';

import { clearAiResponseCache } from '@/data/sqlite/aiRepositories';
import { getDatabase } from '@/data/sqlite/database';
import { getSupabaseClient } from '@/data/supabase/client';
import { aiKeyStore } from '@/services/aiKeyStore';

export interface LocalExportSummary {
  fileUri: string;
  exportedAt: string;
  counts: {
    books: number;
    bookmarks: number;
    highlights: number;
    notes: number;
    knowledgeItems: number;
    learningRecaps: number;
    flashcards: number;
    historyEntries: number;
    voiceTranscripts: number;
  };
}

/**
 * Exports all local structured user data to an app-cache JSON file.
 * STRICT EXCLUSIONS:
 * - API keys (never read or exported)
 * - Raw audio recordings
 * - Raw camera / OCR images
 * - Full copyrighted PDF/EPUB binary files
 */
export async function exportLocalUserData(): Promise<LocalExportSummary> {
  const db = await getDatabase();
  const [
    books,
    progress,
    bookmarks,
    highlights,
    notes,
    savedExplanations,
    knowledgeItems,
    learningRecaps,
    flashcards,
    historyEntries,
    voiceTranscripts,
  ] = await Promise.all([
    db.getAllAsync('SELECT id, title, author, description, language, format, shelf, edition, total_pages, created_at, updated_at FROM books;'),
    db.getAllAsync('SELECT book_id, locator_type, locator_value, chapter_label, progress_percent, updated_at FROM reading_progress;'),
    db.getAllAsync('SELECT * FROM bookmarks;'),
    db.getAllAsync('SELECT * FROM highlights;'),
    db.getAllAsync('SELECT * FROM notes;'),
    db.getAllAsync('SELECT id, book_id, book_title, chapter_label, locator_type, locator_value, selected_text, explanation_json, language, provider, model, created_at FROM saved_explanations;'),
    db.getAllAsync('SELECT * FROM knowledge_items;'),
    db.getAllAsync('SELECT * FROM learning_recaps;'),
    db.getAllAsync('SELECT * FROM flashcards;'),
    db.getAllAsync('SELECT * FROM history_entries;'),
    db.getAllAsync('SELECT id, book_id, spoken_language, output_script, raw_transcript, edited_transcript, punctuated_transcript, translated_text, asr_provider, asr_model, created_at FROM voice_transcripts;'),
  ]);

  const exportedAt = new Date().toISOString();
  const payload = {
    schema: 'iqra_local_export_v1',
    exportedAt,
    exclusions: [
      'API keys are stored exclusively in OS SecureStore and are NEVER exported.',
      'Raw voice audio files, camera/OCR images, and full PDF/EPUB binaries are excluded.',
    ],
    data: {
      books,
      progress,
      bookmarks,
      highlights,
      notes,
      savedExplanations,
      knowledgeItems,
      learningRecaps,
      flashcards,
      historyEntries,
      voiceTranscripts,
    },
  };

  const exportFile = new File(Paths.cache, `iqra-export-${Date.now()}.json`);
  exportFile.write(JSON.stringify(payload, null, 2));
  const fileUri = exportFile.uri;

  return {
    fileUri,
    exportedAt,
    counts: {
      books: books.length,
      bookmarks: bookmarks.length,
      highlights: highlights.length,
      notes: notes.length,
      knowledgeItems: knowledgeItems.length,
      learningRecaps: learningRecaps.length,
      flashcards: flashcards.length,
      historyEntries: historyEntries.length,
      voiceTranscripts: voiceTranscripts.length,
    },
  };
}

/**
 * Deletes ALL local SQLite user data AND removes BYOK API keys from SecureStore.
 * IMPORTANT: This action is LOCAL-ONLY — it does NOT delete a remote Supabase account.
 */
export async function clearAllLocalUserData(): Promise<{ deletedKeys: number }> {
  const db = await getDatabase();
  const tables = [
    'history_entries',
    'vault_sync_outbox',
    'flashcards',
    'learning_recaps',
    'knowledge_items',
    'local_room_book_links',
    'room_sync_outbox',
    'local_room_recaps',
    'local_room_shared_items',
    'local_room_study_collections',
    'local_room_members',
    'local_rooms',
    'voice_transcripts',
    'ai_response_cache',
    'saved_explanations',
    'ai_messages',
    'ai_conversations',
    'reading_sessions',
    'notes',
    'highlights',
    'bookmarks',
    'reading_progress',
    'book_files',
    'books',
    'sync_outbox',
  ];

  await db.withTransactionAsync(async () => {
    for (const table of tables) {
      await db.runAsync(`DELETE FROM ${table};`);
    }
  });

  await Promise.all([
    aiKeyStore.deleteKey('gemini').catch(() => {}),
    aiKeyStore.deleteKey('nvidia').catch(() => {}),
  ]);

  return { deletedKeys: 2 };
}

export const DELETE_ACCOUNT_CONFIRM_PHRASE = 'DELETE_MY_ACCOUNT';

/**
 * Signs out locally without deleting local data or the remote Supabase account.
 */
export async function signOutAccountOnly(): Promise<void> {
  const client = getSupabaseClient();
  try {
    if (client) {
      await client.auth.signOut();
    }
  } finally {
    // Always clear local AI explanation cache on sign-out so cached explanations
    // can never be reused by a different account signing in later.
    await clearAiResponseCache().catch(() => {});
  }
}

/**
 * Permanently deletes the authenticated user's remote Supabase account via the
 * server-side `delete-account` Edge Function (which verifies JWT and deletes ONLY `user.id`).
 * Local data and SecureStore keys are wiped ONLY after confirmed HTTP 200 `{ deleted: true }`.
 */
export async function deleteRemoteSupabaseAccount(confirmationText: string): Promise<{
  deleted: true;
}> {
  if (confirmationText.trim() !== DELETE_ACCOUNT_CONFIRM_PHRASE) {
    throw new Error(`Type ${DELETE_ACCOUNT_CONFIRM_PHRASE} exactly to confirm permanent deletion.`);
  }

  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase is not configured in this build — there is no remote account to delete.');
  }

  const { data: sessionData } = await client.auth.getSession();
  if (!sessionData?.session?.access_token) {
    throw new Error('You must be signed in to permanently delete your remote Supabase account.');
  }

  const { data, error } = await client.functions.invoke('delete-account', {
    body: { confirm: DELETE_ACCOUNT_CONFIRM_PHRASE },
    headers: {
      Authorization: `Bearer ${sessionData.session.access_token}`,
    },
  });

  if (error) {
    throw new Error(
      `Remote account deletion failed (${error.message}). Your local data was NOT erased.`
    );
  }

  const result = data as { deleted?: boolean } | null;
  if (!result?.deleted) {
    throw new Error(
      'Server did not confirm account deletion. Your local data was NOT erased — please retry or contact the administrator.'
    );
  }

  await client.auth.signOut().catch(() => {});
  await clearAllLocalUserData();
  return { deleted: true };
}
