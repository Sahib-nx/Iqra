import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';

import { upsertSharedRoomReaderBook } from '@/data/sqlite/repositories';
import { getSupabaseClient } from '@/data/supabase/client';
import type { BookLanguage, BookWithProgress } from '@/domain/models';
import { sha256LocalFile } from '../../../modules/iqra-installer/src';
import { RoomAccessDeniedError, getCurrentAuthUser } from './roomsService';

export const ROOM_BOOKS_BUCKET = 'room-books';
export const ROOM_BOOK_MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // Matches Supabase Storage bucket limit
export const ROOM_BOOK_SIGNED_URL_TTL_SECONDS = 300; // 5-minute short-lived authenticated access
const STORAGE_LIST_PAGE_SIZE = 100;
const STORAGE_LIST_MAX_PAGES = 50;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

const SHARED_CACHE_DIR = 'iqra-room-books';

/**
 * Security & Offline Contract (honest limitations):
 * 1. Short-lived signed URLs (300s TTL) prevent permanent public exposure, but a URL
 *    minted BEFORE a member is revoked remains valid on Supabase's Storage edge until
 *    its 5-minute TTL expires (no per-token edge revocation list).
 * 2. On the next online check after revocation or unshare, `getRoomSharedBook` fails
 *    or returns null and `clearCachedSharedBook` wipes the local temporary file.
 * 3. Opening a shared room book always checks active membership online first — so
 *    offline reopening of cached shared files is NOT guaranteed. Members who need
 *    guaranteed offline access should keep or import their own local copy.
 */

export interface RoomSharedBookRecord {
  roomId: string;
  uploadedBy: string;
  storagePath: string;
  fileName: string;
  mimeType: 'application/pdf' | 'application/epub+zip';
  bookFormat: 'pdf' | 'epub';
  sizeBytes: number;
  checksum: string | null;
  bookTitle: string;
  bookAuthor: string;
  bookEdition: string | null;
  bookLanguage: BookLanguage;
  bookTotalPages: number | null;
  createdAt: string;
  updatedAt: string;
}

function mapSharedBook(row: Record<string, unknown>): RoomSharedBookRecord {
  const rawLang = String(row.book_language ?? 'en');
  const bookLanguage: BookLanguage =
    rawLang === 'ur' || rawLang === 'ar' || rawLang === 'mixed' ? rawLang : 'en';
  const format = row.book_format === 'epub' ? 'epub' : 'pdf';
  return {
    roomId: String(row.room_id),
    uploadedBy: String(row.uploaded_by),
    storagePath: String(row.storage_path),
    fileName: String(row.file_name),
    mimeType: format === 'epub' ? 'application/epub+zip' : 'application/pdf',
    bookFormat: format,
    sizeBytes: Number(row.size_bytes ?? 0),
    checksum: typeof row.checksum === 'string' && row.checksum.trim() ? row.checksum.trim() : null,
    bookTitle: String(row.book_title ?? ''),
    bookAuthor: String(row.book_author ?? ''),
    bookEdition: typeof row.book_edition === 'string' ? row.book_edition : null,
    bookLanguage,
    bookTotalPages: typeof row.book_total_pages === 'number' ? row.book_total_pages : null,
    createdAt: String(row.created_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
  };
}

function getRoomCacheDir(roomId: string): Directory {
  const safeRoom = roomId.replace(/[^a-zA-Z0-9_-]/g, '');
  const dir = new Directory(Paths.cache, SHARED_CACHE_DIR, safeRoom);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!SHA256_HEX_RE.test(left) || !SHA256_HEX_RE.test(right) || left.length !== right.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

export async function computeSharedFileSha256(file: File): Promise<string> {
  const nativeDigest = await sha256LocalFile(file.uri);
  if (nativeDigest) {
    return nativeDigest.toLowerCase();
  }
  const bytes = await file.bytes();
  const digestBuf = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes);
  return Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function clearCachedSharedBook(roomId: string): void {
  try {
    const safeRoom = roomId.replace(/[^a-zA-Z0-9_-]/g, '');
    const dir = new Directory(Paths.cache, SHARED_CACHE_DIR, safeRoom);
    if (dir.exists) {
      dir.delete();
    }
  } catch {
    // Best-effort cache cleanup
  }
}

export async function getRoomSharedBook(roomId: string): Promise<RoomSharedBookRecord | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client
    .from('room_shared_books')
    .select('*')
    .eq('room_id', roomId)
    .maybeSingle();

  if (error) {
    if (error.code === '42501') {
      clearCachedSharedBook(roomId);
      throw new RoomAccessDeniedError();
    }
    throw new Error(error.message);
  }
  if (!data) {
    clearCachedSharedBook(roomId);
    return null;
  }
  return mapSharedBook(data as Record<string, unknown>);
}

/**
 * Explicit owner-only upload of ONE selected PDF/EPUB to private Supabase Storage.
 * - Requires `rightsConfirmed === true` (never uploads silently).
 * - Computes streaming SHA-256 checksum for integrity verification & deduplication.
 * - Streams uploads via `createSignedUploadUrl` + native `FileSystem.uploadAsync`
 *   when available so 100 MB files are NOT buffered into JavaScript memory.
 * - Rolls back uploaded Storage object if the metadata row upsert fails.
 */
export async function shareBookFileWithRoom(params: {
  roomId: string;
  book: BookWithProgress;
  rightsConfirmed: boolean;
}): Promise<{ sharedBook: RoomSharedBookRecord; deduplicated: boolean }> {
  if (!params.rightsConfirmed) {
    throw new Error('Confirm that you have permission to share this file before uploading.');
  }
  if (params.book.format === 'physical') {
    throw new Error('Only PDF and EPUB digital files can be shared directly.');
  }
  if (!params.book.localUri) {
    throw new Error('Local book file is missing from this device.');
  }

  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const user = await getCurrentAuthUser();
  if (!user) throw new Error('Sign in required to share a book with a room.');

  const localFile = new File(params.book.localUri);
  if (!localFile.exists) {
    throw new Error('Local book file could not be found on this device.');
  }

  const fileSize = localFile.size || params.book.sizeBytes || 0;
  if (fileSize <= 0) {
    throw new Error('The selected file is empty and cannot be shared.');
  }
  if (fileSize > ROOM_BOOK_MAX_UPLOAD_BYTES) {
    throw new Error(
      'This file exceeds the 100 MB shared-room upload limit. Members can import or link their own local copy instead.'
    );
  }

  // Always prefer full-file streaming SHA-256 when available so dedupe + download verification match
  let fullSha256: string | null =
    params.book.checksum && SHA256_HEX_RE.test(params.book.checksum.trim())
      ? params.book.checksum.trim().toLowerCase()
      : null;
  if (!fullSha256) {
    try {
      const computed = await computeSharedFileSha256(localFile);
      if (SHA256_HEX_RE.test(computed)) {
        fullSha256 = computed.toLowerCase();
      }
    } catch {
      fullSha256 = null;
    }
  }

  // Deduplicate if the exact same book checksum is already shared in this room
  const existing = await getRoomSharedBook(params.roomId).catch((err: unknown) => {
    if (err instanceof RoomAccessDeniedError) throw err;
    return null;
  });
  if (
    existing &&
    fullSha256 &&
    existing.checksum &&
    constantTimeHexEqual(existing.checksum, fullSha256) &&
    existing.sizeBytes === fileSize
  ) {
    return { sharedBook: existing, deduplicated: true };
  }

  const ext = params.book.format === 'epub' ? 'epub' : 'pdf';
  const mimeType: 'application/pdf' | 'application/epub+zip' =
    ext === 'epub' ? 'application/epub+zip' : 'application/pdf';
  const safeToken = (fullSha256?.slice(0, 16) || String(Date.now())).replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );
  const storagePath = `${params.roomId}/${safeToken}.${ext}`;

  // Prefer streaming signed upload (zero JS heap spike on 100 MB files)
  const bucket = client.storage.from(ROOM_BOOKS_BUCKET);
  const signedUpload =
    typeof bucket.createSignedUploadUrl === 'function'
      ? await bucket.createSignedUploadUrl(storagePath, { upsert: true })
      : null;

  if (signedUpload?.data?.signedUrl && typeof LegacyFileSystem.uploadAsync === 'function') {
    const uploadRes = await LegacyFileSystem.uploadAsync(
      signedUpload.data.signedUrl,
      localFile.uri,
      {
        httpMethod: 'PUT',
        uploadType: LegacyFileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: {
          'Content-Type': mimeType,
        },
      }
    );
    if (uploadRes.status < 200 || uploadRes.status >= 300) {
      throw new Error(`Upload failed (HTTP ${uploadRes.status}). Please retry.`);
    }
  } else {
    const rawBytes = await localFile.bytes();
    const { error: uploadError } = await bucket.upload(storagePath, rawBytes, {
      contentType: mimeType,
      upsert: true,
    });
    if (uploadError) {
      throw new Error(`Upload failed: ${uploadError.message}`);
    }
  }

  // Upsert metadata; roll back Storage object if DB write fails
  const { data: row, error: dbError } = await client
    .from('room_shared_books')
    .upsert(
      {
        room_id: params.roomId,
        uploaded_by: user.id,
        storage_path: storagePath,
        file_name: params.book.fileName || `${params.book.title}.${ext}`,
        mime_type: mimeType,
        book_format: params.book.format,
        size_bytes: fileSize,
        checksum: fullSha256,
        book_title: params.book.title.trim(),
        book_author: params.book.author.trim(),
        book_edition: params.book.edition?.trim() || null,
        book_language: params.book.language,
        book_total_pages: params.book.totalPages ?? null,
      },
      { onConflict: 'room_id' }
    )
    .select('*')
    .single();

  if (dbError || !row) {
    await bucket.remove([storagePath]).catch(() => {});
    throw new Error(`Could not save shared book metadata: ${dbError?.message ?? 'unknown error'}`);
  }

  // Clean up previous obsolete Storage file if replaced with a different path
  if (existing && existing.storagePath !== storagePath) {
    await bucket.remove([existing.storagePath]).catch(() => {});
  }

  await client.from('room_events').insert({
    room_id: params.roomId,
    actor_id: user.id,
    event_type: 'book_shared',
    summary: `Shared book file: ${params.book.title}`,
  });

  return { sharedBook: mapSharedBook(row as Record<string, unknown>), deduplicated: false };
}

/**
 * Owner-only unshare: removes the private Storage object and deletes the metadata row.
 * Never deletes the owner's personal library copy.
 */
export async function unshareBookFromRoom(roomId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const user = await getCurrentAuthUser();
  if (!user) throw new Error('Sign in required.');

  const existing = await getRoomSharedBook(roomId);
  if (existing) {
    await client.storage.from(ROOM_BOOKS_BUCKET).remove([existing.storagePath]).catch(() => {});
  }
  const { error } = await client.from('room_shared_books').delete().eq('room_id', roomId);
  if (error) throw new Error(error.message);

  clearCachedSharedBook(roomId);
  await client.from('room_events').insert({
    room_id: roomId,
    actor_id: user.id,
    event_type: 'book_unshared',
    summary: 'Unshared the room book file',
  });
}

/**
 * Paginated Storage cleanup called before deleting a room so no orphan private files
 * remain beyond the first 100 objects.
 */
export async function removeAllRoomSharedStorageObjects(roomId: string): Promise<number> {
  const client = getSupabaseClient();
  if (!client) return 0;
  let removedCount = 0;
  try {
    const bucket = client.storage.from(ROOM_BOOKS_BUCKET);
    for (let page = 0; page < STORAGE_LIST_MAX_PAGES; page += 1) {
      const { data: listed, error } = await bucket.list(roomId, {
        limit: STORAGE_LIST_PAGE_SIZE,
        offset: page === 0 ? 0 : 0, // Always read page 0 after deleting the prior batch
      });
      if (error || !listed || listed.length === 0) {
        break;
      }
      const paths = listed.map((item) => `${roomId}/${item.name}`);
      await bucket.remove(paths);
      removedCount += paths.length;
      if (listed.length < STORAGE_LIST_PAGE_SIZE) {
        break;
      }
    }
  } catch {
    // Non-blocking; RLS still prevents new access once the room is deleted
  } finally {
    clearCachedSharedBook(roomId);
  }
  return removedCount;
}

/**
 * Securely opens the creator's shared book directly inside the existing Reader:
 * 1. ALWAYS re-verifies active membership server-side (`getRoomSharedBook` under RLS).
 *    If revoked, unshared, or removed, wipes local temp cache and throws immediately.
 * 2. Streams download directly to disk via `File.createDownloadTask` (zero 100 MB JS RAM spike).
 * 3. Verifies file size AND full SHA-256 checksum (when present in metadata), deleting
 *    corrupted or tampered downloads immediately.
 * 4. Registers an isolated `room_shared` SQLite reader record so personal Library stays untouched.
 */
export async function prepareSharedRoomBookForReader(params: {
  roomId: string;
}): Promise<{ readerBookId: string; localUri: string; fromCache: boolean }> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');
  const user = await getCurrentAuthUser();
  if (!user) throw new Error('Sign in required to open a shared room book.');

  // Authoritative RLS check before touching any cache
  const shared = await getRoomSharedBook(params.roomId);
  if (!shared) {
    throw new RoomAccessDeniedError(
      'This shared book is no longer available. It may have been unshared or your access was removed.'
    );
  }

  const ext = shared.bookFormat === 'epub' ? 'epub' : 'pdf';
  const cacheDir = getRoomCacheDir(params.roomId);
  const tag = (shared.checksum?.slice(0, 12) || String(shared.sizeBytes)).replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );
  const cachedFile = new File(cacheDir, `shared-${tag}.${ext}`);
  const hasValidExpectedSha = Boolean(shared.checksum && SHA256_HEX_RE.test(shared.checksum));

  let fromCache = false;
  let cacheValid = cachedFile.exists && (shared.sizeBytes <= 0 || cachedFile.size === shared.sizeBytes);
  if (cacheValid && hasValidExpectedSha && shared.checksum) {
    try {
      const actualCachedSha = await computeSharedFileSha256(cachedFile);
      if (!constantTimeHexEqual(actualCachedSha, shared.checksum)) {
        cachedFile.delete();
        cacheValid = false;
      }
    } catch {
      cacheValid = false;
    }
  }

  if (!cacheValid) {
    // Short-lived authenticated signed URL (no public bucket exposure)
    const { data: signed, error: signError } = await client.storage
      .from(ROOM_BOOKS_BUCKET)
      .createSignedUrl(shared.storagePath, ROOM_BOOK_SIGNED_URL_TTL_SECONDS);

    if (signError || !signed?.signedUrl) {
      throw new Error(
        `Could not authorize access to the shared book: ${signError?.message ?? 'access denied'}`
      );
    }

    // Stream straight to disk when native download task is available
    let targetFile = cachedFile;
    if (typeof File.createDownloadTask === 'function') {
      const task = File.createDownloadTask(signed.signedUrl, cachedFile);
      const completed = await task.downloadAsync();
      if (!completed) {
        throw new Error('Shared book download was interrupted. Tap Retry.');
      }
      targetFile = completed;
    } else {
      const res = await fetch(signed.signedUrl);
      if (!res.ok) {
        throw new Error(`Could not download shared book (HTTP ${res.status}). Tap Retry.`);
      }
      const arrayBuffer = await res.arrayBuffer();
      if (arrayBuffer.byteLength === 0) {
        throw new Error('Downloaded shared book file was empty. Tap Retry.');
      }
      cachedFile.write(new Uint8Array(arrayBuffer));
    }

    const actualSize = targetFile.size || 0;
    if (actualSize <= 0 || (shared.sizeBytes > 0 && actualSize !== shared.sizeBytes)) {
      try {
        if (targetFile.exists) targetFile.delete();
      } catch {
        // Ignore cleanup failure
      }
      throw new Error('Downloaded shared book size did not match metadata. File was deleted.');
    }

    if (hasValidExpectedSha && shared.checksum) {
      const actualSha = await computeSharedFileSha256(targetFile);
      if (!constantTimeHexEqual(actualSha, shared.checksum)) {
        try {
          if (targetFile.exists) targetFile.delete();
        } catch {
          // Ignore cleanup failure
        }
        throw new Error(
          'Shared book integrity check failed (SHA-256 mismatch). File was deleted.'
        );
      }
    }
  } else {
    fromCache = true;
  }

  const readerBookId = await upsertSharedRoomReaderBook({
    roomId: params.roomId,
    title: shared.bookTitle,
    author: shared.bookAuthor,
    edition: shared.bookEdition,
    format: shared.bookFormat,
    language: shared.bookLanguage,
    totalPages: shared.bookTotalPages,
    localUri: cachedFile.uri,
    fileName: shared.fileName,
    mimeType: shared.mimeType,
    sizeBytes: shared.sizeBytes,
    checksum: shared.checksum,
  });

  return { readerBookId, localUri: cachedFile.uri, fromCache };
}
