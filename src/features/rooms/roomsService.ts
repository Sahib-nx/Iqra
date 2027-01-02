import type { RealtimeChannel } from '@supabase/supabase-js';
import * as Crypto from 'expo-crypto';

import {
  cacheRoomDetail,
  cacheRooms,
  enqueueRoomOutboxOp,
  hasCachedSharedItemWithDigest,
  listPendingRoomOutboxOps,
  markRoomOutboxOpFailed,
  markRoomOutboxOpSynced,
  pruneCachedRoomsNotIn,
  removeCachedRoom,
  removeCachedSharedItem,
  upsertCachedSharedItem,
  upsertCachedStudyCollection,
} from '@/data/sqlite/roomRepositories';
import { clearAiResponseCache } from '@/data/sqlite/aiRepositories';
import { getSupabaseClient } from '@/data/supabase/client';
import type { BookFormat, BookLanguage, LocatorType } from '@/domain/models';
import {
  extractInviteCodeFromInput,
  generateInviteCodeAndHash,
  hashInviteCode,
} from './inviteTokens';
import {
  computeShareSourceDigest,
  defaultProvenanceLabelForItemType,
} from './roomKnowledge';
import { deduplicatePresencePeers, type RealtimeConnectionState } from './roomStatus';
import {
  flushRoomOutbox,
  resolveLocationConflict,
  type OutboxFlushResult,
  type RoomOutboxItem,
} from './syncEngine';

import type {
  ReadingRoom,
  RoomCollectionType,
  RoomDetailBundle,
  RoomInviteMeta,
  RoomMember,
  RoomPresencePeer,
  RoomSessionRecap,
  RoomSharedItem,
  RoomSharedItemType,
  RoomStudyCollection,
} from './types';

export class RoomAccessDeniedError extends Error {
  constructor(message = 'Your access to this room was removed or revoked.') {
    super(message);
    this.name = 'RoomAccessDeniedError';
  }
}

function mapRoom(row: Record<string, unknown>): ReadingRoom {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    description: String(row.description ?? ''),
    ownerId: String(row.owner_id ?? ''),
    bookTitle: String(row.book_title ?? ''),
    bookAuthor: String(row.book_author ?? ''),
    bookEdition: typeof row.book_edition === 'string' ? row.book_edition : null,
    bookFormat: (row.book_format as BookFormat) ?? 'physical',
    bookLanguage: (row.book_language as BookLanguage) ?? 'en',
    bookTotalPages:
      typeof row.book_total_pages === 'number' ? row.book_total_pages : null,
    bookFingerprint:
      typeof row.book_fingerprint === 'string' && row.book_fingerprint.trim().length > 0
        ? row.book_fingerprint.trim()
        : null,
    sharedLocatorType: (row.shared_locator_type as LocatorType) ?? 'physical_page',
    sharedLocatorValue: String(row.shared_locator_value ?? '1'),
    sharedChapterLabel:
      typeof row.shared_chapter_label === 'string' ? row.shared_chapter_label : null,
    sharedProgressPercent: Number(row.shared_progress_percent ?? 0),
    locationVersion: Number(row.location_version ?? 1),
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
  };
}

function mapMember(row: Record<string, unknown>): RoomMember {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    userId: String(row.user_id),
    displayName: String(row.display_name ?? ''),
    role: row.role === 'owner' ? 'owner' : 'member',
    status: (row.status as RoomMember['status']) ?? 'active',
    joinedAt: String(row.joined_at ?? ''),
    revokedAt: typeof row.revoked_at === 'string' ? row.revoked_at : null,
    updatedAt: String(row.updated_at ?? ''),
  };
}

const VALID_SHARED_ITEM_TYPES = new Set<RoomSharedItemType>([
  'note',
  'ai_explanation',
  'reflection',
  'what_we_learned',
  'term',
  'reference',
  'flashcard_deck',
  'comprehension_set',
]);

function mapCollection(row: Record<string, unknown>): RoomStudyCollection {
  const ct = row.collection_type;
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    createdBy: String(row.created_by ?? ''),
    title: String(row.title ?? ''),
    collectionType:
      ct === 'chapter' || ct === 'session' || ct === 'topic' ? ct : 'topic',
    description: String(row.description ?? ''),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  };
}

function mapSharedItem(row: Record<string, unknown>): RoomSharedItem {
  const rawType = String(row.item_type ?? 'note') as RoomSharedItemType;
  const itemType: RoomSharedItemType = VALID_SHARED_ITEM_TYPES.has(rawType)
    ? rawType
    : 'note';
  const rawLang = String(row.language ?? 'en');
  const language: BookLanguage =
    rawLang === 'ur' || rawLang === 'ar' || rawLang === 'mixed' ? rawLang : 'en';
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    authorId: String(row.author_id),
    authorName: String(row.author_name ?? ''),
    itemType,
    collectionId: typeof row.collection_id === 'string' ? row.collection_id : null,
    title: String(row.title ?? ''),
    body: String(row.body ?? ''),
    bookTitle: typeof row.book_title === 'string' ? row.book_title : null,
    chapterLabel: typeof row.chapter_label === 'string' ? row.chapter_label : null,
    locatorType: (row.locator_type as LocatorType | null) ?? null,
    locatorValue: typeof row.locator_value === 'string' ? row.locator_value : null,
    language,
    provenanceLabel:
      typeof row.provenance_label === 'string' && row.provenance_label.trim().length > 0
        ? row.provenance_label.trim()
        : defaultProvenanceLabelForItemType(itemType),
    aiWarnings: typeof row.ai_warnings === 'string' ? row.ai_warnings : null,
    sourceDigest: typeof row.source_digest === 'string' ? row.source_digest : null,
    version: Number(row.version ?? 1),
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  };
}

function mapRecap(row: Record<string, unknown>): RoomSessionRecap {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    createdBy: String(row.created_by),
    readingRange: String(row.reading_range ?? ''),
    summary: String(row.summary ?? ''),
    keyTakeaways: String(row.key_takeaways ?? ''),
    sharedQuestions: String(row.shared_questions ?? ''),
    nextReadingPoint: String(row.next_reading_point ?? ''),
    approvedVoiceTranscript:
      typeof row.approved_voice_transcript === 'string' ? row.approved_voice_transcript : null,
    rawVoiceTranscript:
      typeof row.raw_voice_transcript === 'string' ? row.raw_voice_transcript : null,
    aiGenerated: Boolean(row.ai_generated),
    aiModel: typeof row.ai_model === 'string' ? row.ai_model : null,
    aiWarnings: typeof row.ai_warnings === 'string' ? row.ai_warnings : null,
    createdAt: String(row.created_at ?? ''),
  };
}

export function isInvalidSessionError(message: string | undefined): boolean {
  if (!message) return false;
  return /invalid refresh token|refresh token not found|jwt expired|session not found|invalid_grant|user not found|sub claim/i.test(
    message
  );
}

/**
 * Restores the current authenticated user from the persisted Supabase session FIRST
 * (`getSession()`), so cold restarts and offline reopens preserve authentication and
 * refresh expired access tokens automatically without falsely logging the user out.
 */
export async function getCurrentAuthUser(): Promise<{ id: string; email: string } | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  const session = sessionData?.session ?? null;

  if (session?.user) {
    return { id: session.user.id, email: session.user.email ?? 'Member' };
  }

  // Only treat an explicit invalid/revoked refresh token as signed-out.
  if (sessionError && isInvalidSessionError(sessionError.message)) {
    return null;
  }

  return null;
}

export async function signInWithEmail(email: string, password: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured in this build.');
  const { data: before } = await client.auth.getSession().catch(() => ({ data: { session: null } }));
  const prevUserId = before?.session?.user?.id ?? null;
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw new Error(error.message);
  const nextUserId = data?.session?.user?.id ?? null;
  if (prevUserId !== nextUserId) {
    await clearAiResponseCache().catch(() => {});
  }
}

export async function signUpWithEmail(email: string, password: string): Promise<string> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured in this build.');
  const { data: before } = await client.auth.getSession().catch(() => ({ data: { session: null } }));
  const prevUserId = before?.session?.user?.id ?? null;
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
  });
  if (error) throw new Error(error.message);
  const nextUserId = data?.session?.user?.id ?? null;
  if (data.session && prevUserId !== nextUserId) {
    await clearAiResponseCache().catch(() => {});
  }
  return data.session
    ? 'Account created and signed in.'
    : 'Account created. Check your email to confirm before signing in.';
}

export async function signOutAccount(): Promise<void> {
  const client = getSupabaseClient();
  try {
    if (client) {
      await client.auth.signOut();
    }
  } finally {
    // Always clear local AI explanation cache on room sign-out, even offline or on remote error.
    await clearAiResponseCache().catch(() => {});
  }
}

export async function fetchActiveRooms(): Promise<ReadingRoom[]> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const { data, error } = await client
    .from('reading_rooms')
    .select('*')
    .order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  const rooms = (data ?? []).map((r) => mapRoom(r as Record<string, unknown>));
  await cacheRooms(rooms);
  await pruneCachedRoomsNotIn(rooms.map((r) => r.id));
  return rooms;
}

export async function createReadingRoom(input: {
  name: string;
  description: string;
  bookTitle: string;
  bookAuthor: string;
  bookEdition?: string | null;
  bookFormat: BookFormat;
  bookLanguage?: BookLanguage;
  bookTotalPages?: number | null;
  /** Content SHA-256 fingerprint ONLY — never a local file path */
  bookFingerprint?: string | null;
  sharedChapterLabel?: string | null;
  sharedLocatorValue?: string;
}): Promise<ReadingRoom> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Sign in with Supabase to create a shared room.');
  const user = await getCurrentAuthUser();
  if (!user) throw new Error('Please sign in first to create a room.');
  if (!input.bookTitle.trim()) {
    throw new Error('Select a book from your library before creating a room.');
  }

  const { data, error } = await client
    .from('reading_rooms')
    .insert({
      name: input.name.trim(),
      description: input.description.trim(),
      owner_id: user.id,
      book_title: input.bookTitle.trim(),
      book_author: input.bookAuthor.trim(),
      book_edition: input.bookEdition?.trim() || null,
      book_format: input.bookFormat,
      book_language: input.bookLanguage ?? 'en',
      book_total_pages: input.bookTotalPages ?? null,
      book_fingerprint: input.bookFingerprint?.trim() || null,
      shared_locator_type:
        input.bookFormat === 'pdf'
          ? 'pdf_page'
          : input.bookFormat === 'epub'
            ? 'epub_cfi'
            : 'physical_page',
      shared_locator_value: input.sharedLocatorValue?.trim() || '1',
      shared_chapter_label: input.sharedChapterLabel?.trim() || null,
    })
    .select('*')
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? 'Could not create reading room.');
  }
  const room = mapRoom(data as Record<string, unknown>);
  await cacheRooms([room]);
  return room;
}

export async function createRoomInvite(params: {
  roomId: string;
  expiresInHours: number;
  maxUses?: number;
}): Promise<{ inviteCode: string; meta: RoomInviteMeta }> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const user = await getCurrentAuthUser();
  if (!user) throw new Error('Sign in required.');

  const { code, tokenHash } = await generateInviteCodeAndHash();
  const expiresAt = new Date(Date.now() + params.expiresInHours * 3600 * 1000).toISOString();

  const { data, error } = await client
    .from('room_invites')
    .insert({
      room_id: params.roomId,
      created_by: user.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      max_uses: params.maxUses ?? 10,
    })
    .select('id, room_id, created_by, expires_at, max_uses, use_count, revoked_at, created_at')
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? 'Could not generate invite link.');
  }

  return {
    inviteCode: code,
    meta: {
      id: String(data.id),
      roomId: String(data.room_id),
      createdBy: String(data.created_by),
      expiresAt: String(data.expires_at),
      maxUses: Number(data.max_uses),
      useCount: Number(data.use_count),
      revokedAt: typeof data.revoked_at === 'string' ? data.revoked_at : null,
      createdAt: String(data.created_at),
    },
  };
}

export async function listRoomInvites(roomId: string): Promise<RoomInviteMeta[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client
    .from('room_invites')
    .select('id, room_id, created_by, expires_at, max_uses, use_count, revoked_at, created_at')
    .eq('room_id', roomId)
    .order('created_at', { ascending: false });
  if (error) return [];
  return (data ?? []).map((d) => ({
    id: String(d.id),
    roomId: String(d.room_id),
    createdBy: String(d.created_by),
    expiresAt: String(d.expires_at),
    maxUses: Number(d.max_uses),
    useCount: Number(d.use_count),
    revokedAt: typeof d.revoked_at === 'string' ? d.revoked_at : null,
    createdAt: String(d.created_at),
  }));
}

export async function revokeRoomInvite(inviteId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const { error } = await client
    .from('room_invites')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', inviteId);
  if (error) throw new Error(error.message);
}

export async function joinRoomByCode(rawInput: string, displayName: string): Promise<string> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const code = extractInviteCodeFromInput(rawInput);
  const tokenHash = await hashInviteCode(code);
  const { data, error } = await client.rpc('join_room_by_invite', {
    p_token_hash: tokenHash,
    p_display_name: displayName.trim() || 'Member',
  });
  if (error || typeof data !== 'string') {
    throw new Error(error?.message ?? 'Invite code could not be redeemed.');
  }
  return data;
}

export async function fetchRoomDetail(roomId: string): Promise<RoomDetailBundle> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');

  const [roomRes, membersRes, collectionsRes, itemsRes, recapsRes] = await Promise.all([
    client.from('reading_rooms').select('*').eq('id', roomId).single(),
    client
      .from('room_members')
      .select('*')
      .eq('room_id', roomId)
      .order('role', { ascending: false })
      .order('joined_at', { ascending: true }),
    client
      .from('room_study_collections')
      .select('*')
      .eq('room_id', roomId)
      .order('collection_type', { ascending: true })
      .order('created_at', { ascending: false }),
    client
      .from('room_shared_items')
      .select('*')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false }),
    client
      .from('room_session_recaps')
      .select('*')
      .eq('room_id', roomId)
      .order('created_at', { ascending: false }),
  ]);

  if (roomRes.error || !roomRes.data) {
    const code = roomRes.error?.code ?? '';
    const msg = (roomRes.error?.message ?? '').toLowerCase();
    const isAccessRevoked =
      code === 'PGRST116' ||
      code === '42501' ||
      msg.includes('0 rows') ||
      msg.includes('permission denied') ||
      msg.includes('row-level security');
    if (isAccessRevoked) {
      await removeCachedRoom(roomId);
      throw new RoomAccessDeniedError();
    }
    throw new Error(roomRes.error?.message ?? 'Unable to load room.');
  }

  const bundle: RoomDetailBundle = {
    room: mapRoom(roomRes.data as Record<string, unknown>),
    members: (membersRes.data ?? []).map((m) => mapMember(m as Record<string, unknown>)),
    collections: (collectionsRes.data ?? []).map((c) => mapCollection(c as Record<string, unknown>)),
    sharedItems: (itemsRes.data ?? []).map((i) => mapSharedItem(i as Record<string, unknown>)),
    recaps: (recapsRes.data ?? []).map((r) => mapRecap(r as Record<string, unknown>)),
  };

  await cacheRoomDetail(bundle);
  return bundle;
}

export async function leaveReadingRoom(roomId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const user = await getCurrentAuthUser();
  if (!user) throw new Error('Sign in required.');

  const { error } = await client
    .from('room_members')
    .update({ status: 'left' })
    .eq('room_id', roomId)
    .eq('user_id', user.id);
  if (error) throw new Error(error.message);

  await client.from('room_events').insert({
    room_id: roomId,
    actor_id: user.id,
    event_type: 'member_left',
    summary: 'Left the reading room',
  });
  await removeCachedRoom(roomId);
}

export async function revokeRoomMember(roomId: string, targetUserId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const user = await getCurrentAuthUser();
  if (!user) throw new Error('Sign in required.');

  const { error } = await client
    .from('room_members')
    .update({ status: 'revoked', revoked_at: new Date().toISOString() })
    .eq('room_id', roomId)
    .eq('user_id', targetUserId);
  if (error) throw new Error(error.message);

  await client.from('room_events').insert({
    room_id: roomId,
    actor_id: user.id,
    event_type: 'member_revoked',
    summary: 'Revoked a member',
  });
}

/**
 * Transfers room ownership atomically server-side (RPC enforces active owner -> active member).
 */
export async function transferRoomOwnership(
  roomId: string,
  newOwnerUserId: string
): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const { error } = await client.rpc('transfer_room_ownership', {
    p_room_id: roomId,
    p_new_owner_id: newOwnerUserId,
  });
  if (error) throw new Error(error.message);
}

/**
 * Creator-only permanent room deletion (server-side RPC).
 * Deletes ONLY the room & its child tables — NEVER deletes personal books or private notes.
 */
export async function deleteReadingRoom(roomId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const { error } = await client.rpc('delete_reading_room', {
    p_room_id: roomId,
  });
  if (error) throw new Error(error.message);
  await removeCachedRoom(roomId);
}

export async function updateSharedLocationWithOutbox(input: {
  roomId: string;
  locatorType: LocatorType;
  locatorValue: string;
  chapterLabel: string | null;
  progressPercent: number;
  currentVersion: number;
}): Promise<{ synced: boolean; error?: string }> {
  const payload = {
    shared_locator_type: input.locatorType,
    shared_locator_value: input.locatorValue,
    shared_chapter_label: input.chapterLabel,
    shared_progress_percent: input.progressPercent,
    location_version: input.currentVersion + 1,
  };
  const client = getSupabaseClient();
  if (!client) {
    await enqueueRoomOutboxOp({
      roomId: input.roomId,
      operationType: 'update_location',
      idempotencyKey: `loc:${input.roomId}:${Crypto.randomUUID()}`,
      payload,
      baseVersion: input.currentVersion,
    });
    return { synced: false, error: 'Queued locally — Supabase not configured.' };
  }

  const { error } = await client
    .from('reading_rooms')
    .update(payload)
    .eq('id', input.roomId);

  if (error) {
    await enqueueRoomOutboxOp({
      roomId: input.roomId,
      operationType: 'update_location',
      idempotencyKey: `loc:${input.roomId}:${Crypto.randomUUID()}`,
      payload,
      baseVersion: input.currentVersion,
    });
    return { synced: false, error: error.message };
  }
  return { synced: true };
}

export async function shareItemWithOutbox(input: {
  roomId: string;
  itemType: RoomSharedItemType;
  collectionId?: string | null;
  title: string;
  body: string;
  bookTitle?: string | null;
  chapterLabel?: string | null;
  locatorType?: LocatorType | null;
  locatorValue?: string | null;
  language?: BookLanguage;
  provenanceLabel?: string | null;
  aiWarnings?: string | null;
}): Promise<{ synced: boolean; duplicate?: boolean; error?: string }> {
  const cleanTitle = input.title.trim();
  const cleanBody = input.body.trim();
  if (!cleanBody) {
    throw new Error('Cannot share empty content.');
  }

  const sourceDigest = await computeShareSourceDigest({
    roomId: input.roomId,
    itemType: input.itemType,
    title: cleanTitle,
    body: cleanBody,
  });

  const user = await getCurrentAuthUser();

  // Guard against accidental duplicate publishing by the SAME author (offline or rapid double tap)
  // — matches Postgres UNIQUE (room_id, author_id, source_digest).
  const alreadyCached = await hasCachedSharedItemWithDigest(
    input.roomId,
    sourceDigest,
    user?.id ?? null
  ).catch(() => false);
  if (alreadyCached) {
    return {
      synced: true,
      duplicate: true,
      error: 'Already shared in this room.',
    };
  }

  const payload = {
    room_id: input.roomId,
    author_id: user?.id ?? '',
    author_name: user?.email?.split('@')[0] ?? 'Member',
    item_type: input.itemType,
    collection_id: input.collectionId ?? null,
    title: cleanTitle,
    body: cleanBody,
    book_title: input.bookTitle ?? null,
    chapter_label: input.chapterLabel ?? null,
    locator_type: input.locatorType ?? null,
    locator_value: input.locatorValue ?? null,
    language: input.language ?? 'en',
    provenance_label:
      input.provenanceLabel?.trim() || defaultProvenanceLabelForItemType(input.itemType),
    ai_warnings: input.aiWarnings?.trim() || null,
    source_digest: sourceDigest,
  };

  const client = getSupabaseClient();
  if (!client || !user) {
    await enqueueRoomOutboxOp({
      roomId: input.roomId,
      operationType: 'share_item',
      idempotencyKey: `share:${input.roomId}:${sourceDigest}`,
      payload,
    });
    return { synced: false, error: 'Queued locally — sign in & sync when online.' };
  }

  const { data: insertedRow, error } = await client
    .from('room_shared_items')
    .insert(payload)
    .select('*')
    .single();
  if (error) {
    if (error.code === '23505') {
      return {
        synced: true,
        duplicate: true,
        error: 'Already shared in this room.',
      };
    }
    await enqueueRoomOutboxOp({
      roomId: input.roomId,
      operationType: 'share_item',
      idempotencyKey: `share:${input.roomId}:${sourceDigest}`,
      payload,
    });
    return { synced: false, error: error.message };
  }

  if (insertedRow) {
    await upsertCachedSharedItem(mapSharedItem(insertedRow as Record<string, unknown>)).catch(
      () => {}
    );
  }

  await client.from('room_events').insert({
    room_id: input.roomId,
    actor_id: user.id,
    event_type: 'item_shared',
    summary: `Shared ${defaultProvenanceLabelForItemType(input.itemType).toLowerCase()}`,
  });
  return { synced: true };
}

export async function unshareItemWithOutbox(params: {
  roomId: string;
  itemId: string;
}): Promise<{ synced: boolean; error?: string }> {
  const user = await getCurrentAuthUser();
  const client = getSupabaseClient();

  // Remove from local room cache immediately (does NOT affect private Vault)
  await removeCachedSharedItem(params.itemId).catch(() => {});

  if (!client || !user) {
    await enqueueRoomOutboxOp({
      roomId: params.roomId,
      operationType: 'unshare_item',
      idempotencyKey: `unshare:${params.roomId}:${params.itemId}`,
      payload: { item_id: params.itemId, author_id: user?.id ?? '' },
    });
    return { synced: false, error: 'Removed locally — will sync when online.' };
  }

  const { error } = await client
    .from('room_shared_items')
    .delete()
    .eq('id', params.itemId)
    .eq('author_id', user.id);

  if (error) {
    await enqueueRoomOutboxOp({
      roomId: params.roomId,
      operationType: 'unshare_item',
      idempotencyKey: `unshare:${params.roomId}:${params.itemId}`,
      payload: { item_id: params.itemId, author_id: user.id },
    });
    return { synced: false, error: error.message };
  }

  await client.from('room_events').insert({
    room_id: params.roomId,
    actor_id: user.id,
    event_type: 'item_unshared',
    summary: 'Unshared a published item',
  });
  return { synced: true };
}

export async function createStudyCollectionWithOutbox(input: {
  roomId: string;
  title: string;
  collectionType: RoomCollectionType;
  description?: string;
}): Promise<{ collection: RoomStudyCollection; synced: boolean; error?: string }> {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) {
    throw new Error('Enter a collection title.');
  }
  const user = await getCurrentAuthUser();
  const id = Crypto.randomUUID();
  const now = new Date().toISOString();
  const localCol: RoomStudyCollection = {
    id,
    roomId: input.roomId,
    createdBy: user?.id ?? '',
    title: cleanTitle,
    collectionType: input.collectionType,
    description: (input.description ?? '').trim(),
    createdAt: now,
    updatedAt: now,
  };
  await upsertCachedStudyCollection(localCol).catch(() => {});

  const payload = {
    id,
    room_id: input.roomId,
    created_by: user?.id ?? '',
    title: cleanTitle,
    collection_type: input.collectionType,
    description: localCol.description,
  };

  const client = getSupabaseClient();
  if (!client || !user) {
    await enqueueRoomOutboxOp({
      roomId: input.roomId,
      operationType: 'create_collection',
      idempotencyKey: `coll:${input.roomId}:${id}`,
      payload,
    });
    return {
      collection: localCol,
      synced: false,
      error: 'Saved locally — will sync when online.',
    };
  }

  const { data, error } = await client
    .from('room_study_collections')
    .insert(payload)
    .select('*')
    .single();

  if (error || !data) {
    await enqueueRoomOutboxOp({
      roomId: input.roomId,
      operationType: 'create_collection',
      idempotencyKey: `coll:${input.roomId}:${id}`,
      payload,
    });
    return {
      collection: localCol,
      synced: false,
      error: error?.message ?? 'Queued locally.',
    };
  }

  await client.from('room_events').insert({
    room_id: input.roomId,
    actor_id: user.id,
    event_type: 'collection_created',
    summary: `Created study collection: ${cleanTitle}`,
  });
  const remoteCol = mapCollection(data as Record<string, unknown>);
  await upsertCachedStudyCollection(remoteCol).catch(() => {});
  return { collection: remoteCol, synced: true };
}

export async function createSessionRecapWithOutbox(input: {
  roomId: string;
  readingRange: string;
  summary: string;
  keyTakeaways?: string;
  sharedQuestions: string;
  nextReadingPoint: string;
  approvedVoiceTranscript?: string | null;
  rawVoiceTranscript?: string | null;
  aiGenerated?: boolean;
  aiModel?: string | null;
  aiWarnings?: string | null;
}): Promise<{ synced: boolean; error?: string }> {
  const user = await getCurrentAuthUser();
  const payload = {
    room_id: input.roomId,
    created_by: user?.id ?? '',
    reading_range: input.readingRange.trim(),
    summary: input.summary.trim(),
    key_takeaways: (input.keyTakeaways ?? '').trim(),
    shared_questions: input.sharedQuestions.trim(),
    next_reading_point: input.nextReadingPoint.trim(),
    approved_voice_transcript: input.approvedVoiceTranscript?.trim() || null,
    raw_voice_transcript: input.rawVoiceTranscript?.trim() || null,
    ai_generated: Boolean(input.aiGenerated),
    ai_model: input.aiModel ?? null,
    ai_warnings: input.aiWarnings?.trim() || null,
  };

  const client = getSupabaseClient();
  if (!client || !user) {
    await enqueueRoomOutboxOp({
      roomId: input.roomId,
      operationType: 'create_recap',
      idempotencyKey: `recap:${input.roomId}:${Crypto.randomUUID()}`,
      payload,
    });
    return { synced: false, error: 'Queued locally — sign in & sync when online.' };
  }

  const { error } = await client.from('room_session_recaps').insert(payload);
  if (error) {
    await enqueueRoomOutboxOp({
      roomId: input.roomId,
      operationType: 'create_recap',
      idempotencyKey: `recap:${input.roomId}:${Crypto.randomUUID()}`,
      payload,
    });
    return { synced: false, error: error.message };
  }

  await client.from('room_events').insert({
    room_id: input.roomId,
    actor_id: user.id,
    event_type: 'session_recap',
    summary: 'Posted a session recap',
  });
  return { synced: true };
}

export async function replayPendingRoomOutbox(roomId?: string): Promise<OutboxFlushResult> {
  const items = await listPendingRoomOutboxOps(roomId);
  if (items.length === 0) {
    return { syncedCount: 0, failedCount: 0, remainingCount: 0, nextRetryDelayMs: null };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { syncedCount: 0, failedCount: 0, remainingCount: items.length, nextRetryDelayMs: null };
  }

  return flushRoomOutbox({
    items,
    send: async (item: RoomOutboxItem) => {
      try {
        const parsed = JSON.parse(item.payloadJson) as Record<string, unknown>;
        if (item.operationType === 'update_location') {
          const { data: remoteRow, error: fetchErr } = await client
            .from('reading_rooms')
            .select(
              'shared_locator_type, shared_locator_value, shared_chapter_label, shared_progress_percent, location_version, updated_at'
            )
            .eq('id', item.roomId)
            .single();

          if (fetchErr || !remoteRow) {
            return { ok: false, error: fetchErr?.message ?? 'Room inaccessible.' };
          }

          const localSnap = {
            locatorType: (parsed.shared_locator_type as LocatorType) ?? 'physical_page',
            locatorValue: String(parsed.shared_locator_value ?? '1'),
            chapterLabel:
              typeof parsed.shared_chapter_label === 'string'
                ? parsed.shared_chapter_label
                : null,
            progressPercent: Number(parsed.shared_progress_percent ?? 0),
            locationVersion: Number(parsed.location_version ?? item.baseVersion + 1),
            updatedAt: item.createdAt,
          };
          const remoteSnap = {
            locatorType: (remoteRow.shared_locator_type as LocatorType) ?? 'physical_page',
            locatorValue: String(remoteRow.shared_locator_value ?? '1'),
            chapterLabel:
              typeof remoteRow.shared_chapter_label === 'string'
                ? remoteRow.shared_chapter_label
                : null,
            progressPercent: Number(remoteRow.shared_progress_percent ?? 0),
            locationVersion: Number(remoteRow.location_version ?? 1),
            updatedAt: String(remoteRow.updated_at ?? ''),
          };

          // LWW conflict guard: discard stale offline location instead of downgrading newer remote state
          const decision = resolveLocationConflict(localSnap, remoteSnap);
          if (decision.winner === 'remote') {
            return { ok: true };
          }

          const { error } = await client
            .from('reading_rooms')
            .update({
              ...parsed,
              location_version: Math.max(remoteSnap.locationVersion, localSnap.locationVersion) + 1,
            })
            .eq('id', item.roomId);
          return error ? { ok: false, error: error.message } : { ok: true };
        }
        if (item.operationType === 'share_item') {
          const { error } = await client.from('room_shared_items').insert(parsed);
          if (error && error.code !== '23505') {
            return { ok: false, error: error.message };
          }
          return { ok: true };
        }
        if (item.operationType === 'unshare_item') {
          const itemId = typeof parsed.item_id === 'string' ? parsed.item_id : '';
          const authorId = typeof parsed.author_id === 'string' ? parsed.author_id : '';
          if (!itemId) return { ok: true };
          const query = client.from('room_shared_items').delete().eq('id', itemId);
          const { error } = authorId ? await query.eq('author_id', authorId) : await query;
          return error ? { ok: false, error: error.message } : { ok: true };
        }
        if (item.operationType === 'create_collection') {
          const { error } = await client.from('room_study_collections').insert(parsed);
          if (error && error.code !== '23505') {
            return { ok: false, error: error.message };
          }
          return { ok: true };
        }
        const { error } = await client.from('room_session_recaps').insert(parsed);
        return error ? { ok: false, error: error.message } : { ok: true };
      } catch (err: unknown) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Sync failed',
        };
      }
    },
    onMarkSynced: markRoomOutboxOpSynced,
    onMarkFailed: markRoomOutboxOpFailed,
  });
}

/**
 * Subscribes to Supabase Realtime presence + table changes for one room.
 * Decoupled from data fetching: never torn down on refresh, deduplicates peers
 * by userId, and debounces burst postgres_changes triggers.
 */
export function subscribeToRoomRealtime(params: {
  roomId: string;
  userId: string;
  displayName: string;
  onPresenceChange: (peers: RoomPresencePeer[]) => void;
  onRemoteUpdate: () => void;
  onStatusChange?: (state: RealtimeConnectionState) => void;
}): () => void {
  const client = getSupabaseClient();
  if (!client) {
    params.onStatusChange?.('offline');
    return () => {};
  }

  let disposed = false;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleRemoteRefresh = (): void => {
    if (disposed || refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (!disposed) {
        params.onRemoteUpdate();
      }
    }, 250);
  };

  params.onStatusChange?.('connecting');

  const channel: RealtimeChannel = client.channel(`room:${params.roomId}`, {
    config: { presence: { key: params.userId } },
  });

  channel
    .on('presence', { event: 'sync' }, () => {
      if (disposed) return;
      const state = channel.presenceState<{ userId: string; displayName: string; onlineAt: string }>();
      const rawPeers: RoomPresencePeer[] = [];
      for (const entries of Object.values(state)) {
        for (const e of entries) {
          rawPeers.push({
            userId: e.userId,
            displayName: e.displayName,
            onlineAt: e.onlineAt,
          });
        }
      }
      params.onPresenceChange(deduplicatePresencePeers(rawPeers));
    })
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'reading_rooms', filter: `id=eq.${params.roomId}` },
      scheduleRemoteRefresh
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'room_members', filter: `room_id=eq.${params.roomId}` },
      scheduleRemoteRefresh
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'room_study_collections',
        filter: `room_id=eq.${params.roomId}`,
      },
      scheduleRemoteRefresh
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'room_shared_items', filter: `room_id=eq.${params.roomId}` },
      scheduleRemoteRefresh
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'room_session_recaps', filter: `room_id=eq.${params.roomId}` },
      scheduleRemoteRefresh
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'room_shared_books', filter: `room_id=eq.${params.roomId}` },
      scheduleRemoteRefresh
    )
    .subscribe(async (status) => {
      if (disposed) return;
      if (status === 'SUBSCRIBED') {
        params.onStatusChange?.('live');
        try {
          await channel.track({
            userId: params.userId,
            displayName: params.displayName,
            onlineAt: new Date().toISOString(),
          });
        } catch {
          // Presence track failure should not destabilize channel state
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        params.onStatusChange?.('reconnecting');
      } else if (status === 'CLOSED') {
        params.onStatusChange?.('offline');
      }
    });

  return () => {
    disposed = true;
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    void client.removeChannel(channel);
  };
}
