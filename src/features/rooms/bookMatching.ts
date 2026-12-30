import type { BookFormat, BookLanguage, BookWithProgress } from '@/domain/models';
import type { ReadingRoom } from './types';

export interface SharedBookMetadata {
  bookTitle: string;
  bookAuthor: string;
  bookEdition: string | null;
  bookFormat: BookFormat;
  bookLanguage: BookLanguage;
  bookTotalPages: number | null;
  /** Content SHA-256 fingerprint (from book_files.checksum) — NEVER a local file path */
  bookFingerprint: string | null;
}

/**
 * Extracts strictly shareable bibliographic metadata + file fingerprint.
 * Guarantees localUri, fileName, and internal device paths never leave the device.
 */
export function buildSharedBookMetadata(book: BookWithProgress): SharedBookMetadata {
  const rawChecksum = book.checksum?.trim() ?? '';
  return {
    bookTitle: book.title.trim(),
    bookAuthor: book.author.trim(),
    bookEdition: book.edition?.trim() || null,
    bookFormat: book.format,
    bookLanguage: book.language,
    bookTotalPages: book.totalPages ?? null,
    bookFingerprint: book.format === 'physical' ? null : rawChecksum || null,
  };
}

export interface LocalBookMatch {
  book: BookWithProgress;
  matchedBy: 'explicit_link' | 'fingerprint' | 'metadata';
}

function normalizeMeta(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Matches a room's shared book metadata/fingerprint against the member's local library.
 * Priority:
 *   1. Explicit manual link saved in local_room_book_links
 *   2. Exact SHA-256 bookFingerprint match against book.checksum
 *   3. Exact normalized title + edition + format match (for physical books or checksum-less files)
 */
export function matchLocalBookForRoom(params: {
  room: Pick<ReadingRoom, 'bookTitle' | 'bookEdition' | 'bookFormat' | 'bookFingerprint'>;
  localBooks: readonly BookWithProgress[];
  explicitBookId?: string | null;
}): LocalBookMatch | null {
  if (params.explicitBookId) {
    const linked = params.localBooks.find((b) => b.id === params.explicitBookId);
    if (linked) {
      return { book: linked, matchedBy: 'explicit_link' };
    }
  }

  const targetFp = params.room.bookFingerprint?.trim().toLowerCase() ?? '';
  if (targetFp) {
    const byFp = params.localBooks.find(
      (b) =>
        b.format === params.room.bookFormat &&
        (b.checksum?.trim().toLowerCase() ?? '') === targetFp
    );
    if (byFp) {
      return { book: byFp, matchedBy: 'fingerprint' };
    }
  }

  const targetTitle = normalizeMeta(params.room.bookTitle);
  const targetEdition = normalizeMeta(params.room.bookEdition);
  if (targetTitle && (!targetFp || params.room.bookFormat === 'physical')) {
    const byMeta = params.localBooks.find(
      (b) =>
        b.format === params.room.bookFormat &&
        normalizeMeta(b.title) === targetTitle &&
        (!targetEdition || normalizeMeta(b.edition) === targetEdition)
    );
    if (byMeta) {
      return { book: byMeta, matchedBy: 'metadata' };
    }
  }

  return null;
}

export function formatFingerprintShort(fingerprint: string | null | undefined): string | null {
  const clean = fingerprint?.trim() ?? '';
  if (!clean) return null;
  return clean.slice(0, 12);
}
