import type { BookLanguage, LocatorType } from '@/domain/models';

export type KnowledgeSourceType =
  | 'explanation'
  | 'note'
  | 'reflection'
  | 'recap'
  | 'term'
  | 'reference';

export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

export type FlashcardType = 'flashcard' | 'comprehension';

export interface KnowledgeItemRecord {
  id: string;
  ownerId: string;
  sourceType: KnowledgeSourceType;
  sourceId: string | null;
  bookId: string | null;
  bookTitle: string | null;
  chapterLabel: string | null;
  locatorType: LocatorType | null;
  locatorValue: string | null;
  roomId: string | null;
  roomName: string | null;
  title: string;
  body: string;
  topicTags: string[];
  language: BookLanguage;
  provenanceLabel: string;
  searchableText: string;
  visibility: 'private';
  createdAt: string;
  updatedAt: string;
  syncedAt: string | null;
}

export interface LearningRecapRecord {
  id: string;
  ownerId: string;
  roomId: string | null;
  bookId: string | null;
  bookTitle: string | null;
  chapterLabel: string | null;
  locatorType: LocatorType | null;
  locatorValue: string | null;
  title: string;
  whatHappened: string;
  whatWeLearned: string;
  nasiha: string;
  practicalActions: string;
  questionsToInvestigate: string;
  ourReflections: string;
  approvalStatus: 'draft' | 'approved';
  aiGenerated: boolean;
  aiModel: string | null;
  aiWarnings: string | null;
  language: BookLanguage;
  visibility: 'private';
  createdAt: string;
  updatedAt: string;
}

export interface FlashcardRecord {
  id: string;
  ownerId: string;
  sourceType: string | null;
  sourceId: string | null;
  bookId: string | null;
  bookTitle: string | null;
  chapterLabel: string | null;
  locatorType: LocatorType | null;
  locatorValue: string | null;
  question: string;
  answer: string;
  cardType: FlashcardType;
  provenanceLabel: string;
  difficulty: ReviewRating;
  reps: number;
  lapses: number;
  easeFactor: number;
  intervalDays: number;
  nextReviewAt: string;
  lastReviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface VaultFilterCriteria {
  query?: string;
  bookTitle?: string | 'all';
  chapterLabel?: string | 'all';
  topic?: string | 'all';
  language?: BookLanguage | 'all';
  roomName?: string | 'all';
  sourceType?: KnowledgeSourceType | 'all';
}

export interface VaultOutboxItem {
  id: string;
  entityType: 'knowledge_item' | 'learning_recap' | 'flashcard';
  entityId: string;
  operation: 'upsert' | 'delete';
  idempotencyKey: string;
  payloadJson: string;
  retryCount: number;
  status: 'pending' | 'failed';
  lastError: string | null;
  createdAt: string;
}
