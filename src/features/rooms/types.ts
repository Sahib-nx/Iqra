import type { BookFormat, BookLanguage, LocatorType } from '@/domain/models';

export interface ReadingRoom {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  bookTitle: string;
  bookAuthor: string;
  bookEdition: string | null;
  bookFormat: BookFormat;
  bookLanguage: BookLanguage;
  bookTotalPages: number | null;
  /** Content SHA-256 fingerprint for matching local copies — NEVER a local file path */
  bookFingerprint: string | null;
  sharedLocatorType: LocatorType;
  sharedLocatorValue: string;
  sharedChapterLabel: string | null;
  sharedProgressPercent: number;
  locationVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface RoomMember {
  id: string;
  roomId: string;
  userId: string;
  displayName: string;
  role: 'owner' | 'member';
  status: 'active' | 'left' | 'revoked';
  joinedAt: string;
  revokedAt: string | null;
  updatedAt: string;
}

export interface RoomInviteMeta {
  id: string;
  roomId: string;
  createdBy: string;
  expiresAt: string;
  maxUses: number;
  useCount: number;
  revokedAt: string | null;
  createdAt: string;
}

export type RoomSharedItemType =
  | 'note'
  | 'ai_explanation'
  | 'reflection'
  | 'what_we_learned'
  | 'term'
  | 'reference'
  | 'flashcard_deck'
  | 'comprehension_set';

export type RoomCollectionType = 'chapter' | 'session' | 'topic';

export interface RoomStudyCollection {
  id: string;
  roomId: string;
  createdBy: string;
  title: string;
  collectionType: RoomCollectionType;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoomSharedItem {
  id: string;
  roomId: string;
  authorId: string;
  authorName: string;
  itemType: RoomSharedItemType;
  collectionId: string | null;
  title: string;
  body: string;
  bookTitle: string | null;
  chapterLabel: string | null;
  locatorType: LocatorType | null;
  locatorValue: string | null;
  language: BookLanguage;
  provenanceLabel: string;
  aiWarnings: string | null;
  sourceDigest: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface RoomSessionRecap {
  id: string;
  roomId: string;
  createdBy: string;
  readingRange: string;
  summary: string;
  keyTakeaways: string;
  sharedQuestions: string;
  nextReadingPoint: string;
  approvedVoiceTranscript: string | null;
  rawVoiceTranscript: string | null;
  aiGenerated: boolean;
  aiModel: string | null;
  aiWarnings: string | null;
  createdAt: string;
}

export interface RoomPresencePeer {
  userId: string;
  displayName: string;
  onlineAt: string;
}

export interface RoomDetailBundle {
  room: ReadingRoom;
  members: RoomMember[];
  collections: RoomStudyCollection[];
  sharedItems: RoomSharedItem[];
  recaps: RoomSessionRecap[];
}
