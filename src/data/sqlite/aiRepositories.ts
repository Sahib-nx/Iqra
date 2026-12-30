import * as Crypto from 'expo-crypto';

import type { LocatorType } from '@/domain/models';
import {
  canCacheExplanation,
  type CacheEntry,
  type ExplanationCacheStore,
} from '@/features/ai/cache';
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_NVIDIA_MODEL,
  getModelsForProvider,
} from '@/features/ai/modelRegistry';
import type {
  AiConversationRecord,
  AiDetailLevel,
  AiMessageRecord,
  AiProviderId,
  AiTargetLanguage,
  AiTaskType,
  AiUserSettings,
  ExplainSelectionV1,
  SavedExplanationRecord,
} from '@/features/ai/types';
import { getDatabase, GUEST_USER_ID } from './database';

function nowIso(): string {
  return new Date().toISOString();
}

function newId(): string {
  return Crypto.randomUUID();
}

export const DEFAULT_AI_USER_SETTINGS: AiUserSettings = {
  geminiEnabled: true,
  nvidiaEnabled: false,
  allowFallbackOnInvalidKey: false,
  geminiModel: DEFAULT_GEMINI_MODEL,
  nvidiaModel: DEFAULT_NVIDIA_MODEL,
  defaultLanguage: 'en',
};

interface ProviderSettingsRow {
  gemini_enabled: number;
  nvidia_enabled: number;
  allow_fallback_on_invalid_key: number;
  gemini_model: string;
  nvidia_model: string;
  default_language: AiTargetLanguage;
}

/**
 * Loads non-secret AI provider settings.
 * API keys are NEVER stored in SQLite — use `src/services/aiKeyStore.ts` (SecureStore).
 */
export async function getAiUserSettings(): Promise<AiUserSettings> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<ProviderSettingsRow>(
    `SELECT gemini_enabled, nvidia_enabled, allow_fallback_on_invalid_key,
            gemini_model, nvidia_model, default_language
     FROM user_provider_settings
     WHERE owner_id = ?;`,
    [GUEST_USER_ID]
  );

  if (!row) {
    return { ...DEFAULT_AI_USER_SETTINGS };
  }

  const validGeminiIds = new Set(getModelsForProvider('gemini').map((m) => m.id));
  const validNvidiaIds = new Set(getModelsForProvider('nvidia').map((m) => m.id));
  const geminiModel = validGeminiIds.has(row.gemini_model)
    ? row.gemini_model
    : DEFAULT_GEMINI_MODEL;
  const nvidiaModel = validNvidiaIds.has(row.nvidia_model)
    ? row.nvidia_model
    : DEFAULT_NVIDIA_MODEL;

  return {
    geminiEnabled: row.gemini_enabled === 1,
    nvidiaEnabled: row.nvidia_enabled === 1,
    allowFallbackOnInvalidKey: row.allow_fallback_on_invalid_key === 1,
    geminiModel,
    nvidiaModel,
    defaultLanguage: row.default_language === 'ur' ? 'ur' : 'en',
  };
}

export async function saveAiUserSettings(settings: AiUserSettings): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO user_provider_settings (
       owner_id, gemini_enabled, nvidia_enabled, allow_fallback_on_invalid_key,
       gemini_model, nvidia_model, default_language, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id) DO UPDATE SET
       gemini_enabled = excluded.gemini_enabled,
       nvidia_enabled = excluded.nvidia_enabled,
       allow_fallback_on_invalid_key = excluded.allow_fallback_on_invalid_key,
       gemini_model = excluded.gemini_model,
       nvidia_model = excluded.nvidia_model,
       default_language = excluded.default_language,
       updated_at = excluded.updated_at;`,
    [
      GUEST_USER_ID,
      settings.geminiEnabled ? 1 : 0,
      settings.nvidiaEnabled ? 1 : 0,
      settings.allowFallbackOnInvalidKey ? 1 : 0,
      settings.geminiModel,
      settings.nvidiaModel,
      settings.defaultLanguage,
      nowIso(),
    ]
  );
}

interface CacheRow {
  cache_key: string;
  provider: AiProviderId;
  model: string;
  prompt_version: string;
  language: AiTargetLanguage;
  detail_level: AiDetailLevel;
  explanation_json: string;
  created_at: string;
  expires_at: string;
}

export function createSqliteExplanationCache(): ExplanationCacheStore {
  return {
    async get(cacheKey: string): Promise<CacheEntry | null> {
      const db = await getDatabase();
      const row = await db.getFirstAsync<CacheRow>(
        `SELECT cache_key, provider, model, prompt_version, language, detail_level,
                explanation_json, created_at, expires_at
         FROM ai_response_cache
         WHERE cache_key = ?;`,
        [cacheKey]
      );
      if (!row) {
        return null;
      }
      try {
        const explanation = JSON.parse(row.explanation_json) as ExplainSelectionV1;
        if (!canCacheExplanation(explanation)) {
          return null;
        }
        return {
          cacheKey: row.cache_key,
          provider: row.provider,
          model: row.model,
          promptVersion: row.prompt_version,
          language: row.language,
          detail: row.detail_level,
          explanation,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
        };
      } catch {
        return null;
      }
    },

    async set(entry: CacheEntry): Promise<void> {
      // Double-enforce: never persist partial/incomplete/self-verified responses
      if (!canCacheExplanation(entry.explanation)) {
        return;
      }
      const db = await getDatabase();
      await db.runAsync(
        `INSERT INTO ai_response_cache (
           cache_key, provider, model, prompt_version, language, detail_level,
           explanation_json, created_at, expires_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           provider = excluded.provider,
           model = excluded.model,
           prompt_version = excluded.prompt_version,
           language = excluded.language,
           detail_level = excluded.detail_level,
           explanation_json = excluded.explanation_json,
           created_at = excluded.created_at,
           expires_at = excluded.expires_at;`,
        [
          entry.cacheKey,
          entry.provider,
          entry.model,
          entry.promptVersion,
          entry.language,
          entry.detail,
          JSON.stringify(entry.explanation),
          entry.createdAt,
          entry.expiresAt,
        ]
      );
    },

    async clear(): Promise<void> {
      const db = await getDatabase();
      await db.runAsync('DELETE FROM ai_response_cache;');
    },
  };
}

export async function createAiConversation(input: {
  bookId: string | null;
  title: string;
  contextSummary?: string;
}): Promise<AiConversationRecord> {
  const db = await getDatabase();
  const id = newId();
  const ts = nowIso();
  const summary = input.contextSummary ?? '';
  await db.runAsync(
    `INSERT INTO ai_conversations (id, owner_id, book_id, title, context_summary, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?);`,
    [id, GUEST_USER_ID, input.bookId, input.title.trim().slice(0, 140), summary, ts, ts]
  );
  return {
    id,
    ownerId: GUEST_USER_ID,
    bookId: input.bookId,
    title: input.title.trim().slice(0, 140),
    contextSummary: summary,
    createdAt: ts,
    updatedAt: ts,
  };
}

export async function addAiMessage(input: {
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: AiProviderId | null;
  model?: string | null;
  taskType: AiTaskType;
}): Promise<AiMessageRecord> {
  const db = await getDatabase();
  const id = newId();
  const ts = nowIso();
  await db.runAsync(
    `INSERT INTO ai_messages (id, conversation_id, owner_id, role, content, provider, model, task_type, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      id,
      input.conversationId,
      GUEST_USER_ID,
      input.role,
      input.content,
      input.provider ?? null,
      input.model ?? null,
      input.taskType,
      ts,
    ]
  );
  await db.runAsync(
    'UPDATE ai_conversations SET updated_at = ? WHERE id = ?;',
    [ts, input.conversationId]
  );
  return {
    id,
    conversationId: input.conversationId,
    ownerId: GUEST_USER_ID,
    role: input.role,
    content: input.content,
    provider: input.provider ?? null,
    model: input.model ?? null,
    taskType: input.taskType,
    createdAt: ts,
  };
}

export async function listAiMessages(conversationId: string): Promise<AiMessageRecord[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    id: string;
    conversation_id: string;
    owner_id: string;
    role: 'user' | 'assistant';
    content: string;
    provider: AiProviderId | null;
    model: string | null;
    task_type: AiTaskType;
    created_at: string;
  }>(
    `SELECT id, conversation_id, owner_id, role, content, provider, model, task_type, created_at
     FROM ai_messages
     WHERE conversation_id = ?
     ORDER BY created_at ASC;`,
    [conversationId]
  );
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    ownerId: r.owner_id,
    role: r.role,
    content: r.content,
    provider: r.provider,
    model: r.model,
    taskType: r.task_type,
    createdAt: r.created_at,
  }));
}

export async function saveExplanationPrivately(input: {
  bookId: string;
  bookTitle: string;
  bookEdition: string | null;
  chapterLabel: string | null;
  locatorType: LocatorType;
  locatorValue: string;
  selectedText: string;
  explanation: ExplainSelectionV1;
  language: AiTargetLanguage;
  provider: AiProviderId;
  model: string;
}): Promise<SavedExplanationRecord> {
  if (!canCacheExplanation(input.explanation)) {
    throw new Error('Cannot save an incomplete or unvalidated explanation.');
  }
  const db = await getDatabase();
  const id = newId();
  const ts = nowIso();
  await db.runAsync(
    `INSERT INTO saved_explanations (
       id, owner_id, book_id, book_title, book_edition, chapter_label,
       locator_type, locator_value, selected_text, explanation_json,
       language, provider, model, visibility, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', ?);`,
    [
      id,
      GUEST_USER_ID,
      input.bookId,
      input.bookTitle,
      input.bookEdition,
      input.chapterLabel,
      input.locatorType,
      input.locatorValue,
      input.selectedText,
      JSON.stringify(input.explanation),
      input.language,
      input.provider,
      input.model,
      ts,
    ]
  );
  return {
    id,
    ownerId: GUEST_USER_ID,
    bookId: input.bookId,
    bookTitle: input.bookTitle,
    bookEdition: input.bookEdition,
    chapterLabel: input.chapterLabel,
    locatorType: input.locatorType,
    locatorValue: input.locatorValue,
    selectedText: input.selectedText,
    explanation: input.explanation,
    language: input.language,
    provider: input.provider,
    model: input.model,
    visibility: 'private',
    createdAt: ts,
  };
}

export async function listSavedExplanations(bookId: string): Promise<SavedExplanationRecord[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    id: string;
    owner_id: string;
    book_id: string;
    book_title: string;
    book_edition: string | null;
    chapter_label: string | null;
    locator_type: LocatorType;
    locator_value: string;
    selected_text: string;
    explanation_json: string;
    language: AiTargetLanguage;
    provider: AiProviderId;
    model: string;
    visibility: 'private';
    created_at: string;
  }>(
    `SELECT id, owner_id, book_id, book_title, book_edition, chapter_label,
            locator_type, locator_value, selected_text, explanation_json,
            language, provider, model, visibility, created_at
     FROM saved_explanations
     WHERE owner_id = ? AND book_id = ?
     ORDER BY created_at DESC;`,
    [GUEST_USER_ID, bookId]
  );
  const out: SavedExplanationRecord[] = [];
  for (const r of rows) {
    try {
      out.push({
        id: r.id,
        ownerId: r.owner_id,
        bookId: r.book_id,
        bookTitle: r.book_title,
        bookEdition: r.book_edition,
        chapterLabel: r.chapter_label,
        locatorType: r.locator_type,
        locatorValue: r.locator_value,
        selectedText: r.selected_text,
        explanation: JSON.parse(r.explanation_json) as ExplainSelectionV1,
        language: r.language,
        provider: r.provider,
        model: r.model,
        visibility: 'private',
        createdAt: r.created_at,
      });
    } catch {
      // Skip corrupted record safely
    }
  }
  return out;
}

export async function deleteSavedExplanation(id: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync('DELETE FROM saved_explanations WHERE id = ? AND owner_id = ?;', [
    id,
    GUEST_USER_ID,
  ]);
}
