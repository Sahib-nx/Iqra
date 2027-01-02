export type BookFormat = 'pdf' | 'epub' | 'physical';

export type BookLanguage = 'en' | 'ur' | 'ar' | 'mixed';

export type ShelfCategory =
  | 'seerah'
  | 'hadith'
  | 'prophets'
  | 'aqeedah'
  | 'fiqh'
  | 'history'
  | 'akhlaq'
  | 'custom';

export type LocatorType = 'pdf_page' | 'epub_cfi' | 'physical_page';

export type HighlightColor = 'brass' | 'emerald' | 'neutral';

export type NoteType = 'personal' | 'reflection' | 'summary';

export type UrduScriptPreference = 'nastaliq' | 'naskh';

export type ReaderPaperTheme = 'canvas' | 'sepia' | 'dark';

export interface ShelfDefinition {
  key: ShelfCategory | 'all' | 'physical';
  label: string;
}

export const SHELF_CATEGORIES: readonly ShelfDefinition[] = [
  { key: 'all', label: 'All' },
  { key: 'seerah', label: 'Seerah' },
  { key: 'hadith', label: 'Hadith' },
  { key: 'prophets', label: 'Prophets' },
  { key: 'aqeedah', label: 'Aqeedah' },
  { key: 'fiqh', label: 'Fiqh' },
  { key: 'history', label: 'History' },
  { key: 'akhlaq', label: 'Akhlaq' },
  { key: 'physical', label: 'Physical' },
];

export interface BookRecord {
  id: string;
  ownerId: string;
  title: string;
  author: string;
  description: string | null;
  language: BookLanguage;
  format: BookFormat;
  shelf: ShelfCategory;
  edition: string | null;
  totalPages: number | null;
  sourceType: 'user_import' | 'physical_entry' | 'public_domain' | 'room_shared';
  localUri: string | null;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  checksum: string | null;
  fileStatus: 'ready' | 'indexing' | 'missing' | 'error' | 'metadata_only';
  createdAt: string;
  updatedAt: string;
}

export interface ReadingProgressRecord {
  id: string;
  userId: string;
  bookId: string;
  locatorType: LocatorType;
  locatorValue: string;
  chapterLabel: string | null;
  progressPercent: number;
  updatedAt: string;
}

export interface BookWithProgress extends BookRecord {
  progress: ReadingProgressRecord | null;
}

export interface BookmarkRecord {
  id: string;
  userId: string;
  bookId: string;
  locatorType: LocatorType;
  locatorValue: string;
  label: string;
  visibility: 'private';
  createdAt: string;
  updatedAt: string;
}

export interface HighlightRect {
  /** Normalized page-relative coordinates in [0, 1] — zoom, width & rotation independent */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HighlightRecord {
  id: string;
  userId: string;
  bookId: string;
  selectedText: string;
  locatorType: LocatorType;
  locatorValue: string;
  chapterLabel: string | null;
  color: HighlightColor;
  /** Optional normalized page-relative rects for exact coordinate PDF highlights */
  rects?: HighlightRect[] | null;
  visibility: 'private';
  createdAt: string;
  updatedAt: string;
}

export interface NoteRecord {
  id: string;
  ownerId: string;
  bookId: string | null;
  title: string;
  body: string;
  noteType: NoteType;
  visibility: 'private';
  locatorType: LocatorType | null;
  locatorValue: string | null;
  chapterLabel: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReaderPreferences {
  urduScript: UrduScriptPreference;
  paperTheme: ReaderPaperTheme;
  fontSize: number;
  lineHeightMultiplier: number;
  libraryView: 'list' | 'grid';
}

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  urduScript: 'nastaliq',
  paperTheme: 'canvas',
  fontSize: 17,
  lineHeightMultiplier: 1.65,
  libraryView: 'list',
};
