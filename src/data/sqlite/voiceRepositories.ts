import * as Crypto from 'expo-crypto';

import type { LocatorType } from '@/domain/models';
import type {
  TranslationDirection,
  UrduOutputScript,
  VoiceSpokenLanguage,
  VoiceTranscriptRecord,
} from '@/features/voice/types';
import { getDatabase, GUEST_USER_ID } from './database';

function nowIso(): string {
  return new Date().toISOString();
}

function newId(): string {
  return Crypto.randomUUID();
}

/**
 * Stores voice transcript text versions ONLY (immutable raw_transcript + separate
 * edited / punctuated / translated derived fields).
 * NEVER stores raw audio blobs or API keys in SQLite.
 */
export async function saveVoiceTranscript(input: {
  bookId: string | null;
  locatorType: LocatorType | null;
  locatorValue: string | null;
  spokenLanguage: VoiceSpokenLanguage;
  outputScript: UrduOutputScript;
  rawTranscript: string;
  editedTranscript?: string | null;
  punctuatedTranscript?: string | null;
  translatedText?: string | null;
  translationDirection?: TranslationDirection | null;
  asrProvider: 'gemini';
  asrModel: string;
}): Promise<VoiceTranscriptRecord> {
  const db = await getDatabase();
  const id = newId();
  const ts = nowIso();

  await db.runAsync(
    `INSERT INTO voice_transcripts (
       id, owner_id, book_id, locator_type, locator_value,
       spoken_language, output_script, raw_transcript,
       edited_transcript, punctuated_transcript,
       translated_text, translation_direction,
       asr_provider, asr_model, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      id,
      GUEST_USER_ID,
      input.bookId,
      input.locatorType,
      input.locatorValue,
      input.spokenLanguage,
      input.outputScript,
      input.rawTranscript,
      input.editedTranscript ?? null,
      input.punctuatedTranscript ?? null,
      input.translatedText ?? null,
      input.translationDirection ?? null,
      input.asrProvider,
      input.asrModel,
      ts,
      ts,
    ]
  );

  return {
    id,
    ownerId: GUEST_USER_ID,
    bookId: input.bookId,
    locatorType: input.locatorType,
    locatorValue: input.locatorValue,
    spokenLanguage: input.spokenLanguage,
    outputScript: input.outputScript,
    rawTranscript: input.rawTranscript,
    editedTranscript: input.editedTranscript ?? null,
    punctuatedTranscript: input.punctuatedTranscript ?? null,
    translatedText: input.translatedText ?? null,
    translationDirection: input.translationDirection ?? null,
    asrProvider: input.asrProvider,
    asrModel: input.asrModel,
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function listVoiceTranscripts(bookId?: string): Promise<VoiceTranscriptRecord[]> {
  const db = await getDatabase();
  const rows = bookId
    ? await db.getAllAsync<{
        id: string;
        owner_id: string;
        book_id: string | null;
        locator_type: LocatorType | null;
        locator_value: string | null;
        spoken_language: VoiceSpokenLanguage;
        output_script: UrduOutputScript;
        raw_transcript: string;
        edited_transcript: string | null;
        punctuated_transcript: string | null;
        translated_text: string | null;
        translation_direction: TranslationDirection | null;
        asr_provider: 'gemini';
        asr_model: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT * FROM voice_transcripts
         WHERE owner_id = ? AND book_id = ?
         ORDER BY created_at DESC LIMIT 50;`,
        [GUEST_USER_ID, bookId]
      )
    : await db.getAllAsync<{
        id: string;
        owner_id: string;
        book_id: string | null;
        locator_type: LocatorType | null;
        locator_value: string | null;
        spoken_language: VoiceSpokenLanguage;
        output_script: UrduOutputScript;
        raw_transcript: string;
        edited_transcript: string | null;
        punctuated_transcript: string | null;
        translated_text: string | null;
        translation_direction: TranslationDirection | null;
        asr_provider: 'gemini';
        asr_model: string;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT * FROM voice_transcripts
         WHERE owner_id = ?
         ORDER BY created_at DESC LIMIT 50;`,
        [GUEST_USER_ID]
      );

  return rows.map((r) => ({
    id: r.id,
    ownerId: r.owner_id,
    bookId: r.book_id,
    locatorType: r.locator_type,
    locatorValue: r.locator_value,
    spokenLanguage: r.spoken_language,
    outputScript: r.output_script,
    rawTranscript: r.raw_transcript,
    editedTranscript: r.edited_transcript,
    punctuatedTranscript: r.punctuated_transcript,
    translatedText: r.translated_text,
    translationDirection: r.translation_direction,
    asrProvider: r.asr_provider,
    asrModel: r.asr_model,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}
