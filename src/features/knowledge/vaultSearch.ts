import type { KnowledgeItemRecord, VaultFilterCriteria } from './types';

export function buildSearchableText(params: {
  title: string;
  body: string;
  bookTitle?: string | null;
  chapterLabel?: string | null;
  roomName?: string | null;
  topicTags?: readonly string[];
}): string {
  return [
    params.title,
    params.body,
    params.bookTitle ?? '',
    params.chapterLabel ?? '',
    params.roomName ?? '',
    ...(params.topicTags ?? []),
  ]
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Pure local-first search & multi-facet filter scoped STRICTLY to the
 * specified ownerId (never leaks another user's private records).
 */
export function filterKnowledgeItems(
  items: readonly KnowledgeItemRecord[],
  criteria: VaultFilterCriteria,
  currentOwnerId: string
): KnowledgeItemRecord[] {
  const q = (criteria.query ?? '').trim().toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);

  return items.filter((item) => {
    // Hard ownership boundary (defense-in-depth alongside SQLite WHERE & Supabase RLS)
    if (item.ownerId !== currentOwnerId) {
      return false;
    }

    if (criteria.sourceType && criteria.sourceType !== 'all' && item.sourceType !== criteria.sourceType) {
      return false;
    }
    if (criteria.language && criteria.language !== 'all' && item.language !== criteria.language) {
      return false;
    }
    if (
      criteria.bookTitle &&
      criteria.bookTitle !== 'all' &&
      (item.bookTitle ?? '') !== criteria.bookTitle
    ) {
      return false;
    }
    if (
      criteria.chapterLabel &&
      criteria.chapterLabel !== 'all' &&
      (item.chapterLabel ?? '') !== criteria.chapterLabel
    ) {
      return false;
    }
    if (
      criteria.roomName &&
      criteria.roomName !== 'all' &&
      (item.roomName ?? '') !== criteria.roomName
    ) {
      return false;
    }
    if (
      criteria.topic &&
      criteria.topic !== 'all' &&
      !item.topicTags.some((t) => t.toLowerCase() === criteria.topic?.toLowerCase())
    ) {
      return false;
    }

    if (terms.length > 0) {
      const haystack =
        item.searchableText ||
        buildSearchableText({
          title: item.title,
          body: item.body,
          bookTitle: item.bookTitle,
          chapterLabel: item.chapterLabel,
          roomName: item.roomName,
          topicTags: item.topicTags,
        });
      for (const term of terms) {
        if (!haystack.includes(term)) {
          return false;
        }
      }
    }

    return true;
  });
}

export function extractUniqueFilterOptions(items: readonly KnowledgeItemRecord[]) {
  const books = new Set<string>();
  const chapters = new Set<string>();
  const topics = new Set<string>();
  const rooms = new Set<string>();

  for (const item of items) {
    if (item.bookTitle) books.add(item.bookTitle);
    if (item.chapterLabel) chapters.add(item.chapterLabel);
    if (item.roomName) rooms.add(item.roomName);
    for (const tag of item.topicTags) {
      if (tag.trim()) topics.add(tag.trim());
    }
  }

  return {
    books: Array.from(books).sort(),
    chapters: Array.from(chapters).sort(),
    topics: Array.from(topics).sort(),
    rooms: Array.from(rooms).sort(),
  };
}
