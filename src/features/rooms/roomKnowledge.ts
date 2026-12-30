import * as Crypto from 'expo-crypto';

import type { BookLanguage } from '@/domain/models';
import type {
  FlashcardType,
  KnowledgeSourceType,
  LearningRecapRecord,
} from '@/features/knowledge/types';
import type {
  RoomSessionRecap,
  RoomSharedItem,
  RoomSharedItemType,
} from './types';

export type RoomKnowledgeCategory =
  | 'learned'
  | 'notes'
  | 'explanations'
  | 'revision';

export const ROOM_KNOWLEDGE_CATEGORIES: readonly {
  key: RoomKnowledgeCategory;
  label: string;
}[] = [
  { key: 'learned', label: 'What We Learned' },
  { key: 'notes', label: 'Notes & Reflections' },
  { key: 'explanations', label: 'Explanations & Refs' },
  { key: 'revision', label: 'Revision' },
];

export interface SharedRevisionCard {
  question: string;
  answer: string;
  cardType: FlashcardType;
}

export interface SharedRevisionSetPayload {
  cards: SharedRevisionCard[];
  sourceTitle?: string | null;
  provenanceLabel?: string | null;
}

export interface WhatWeLearnedSectionSelection {
  whatHappened: boolean;
  whatWeLearned: boolean;
  nasiha: boolean;
  practicalActions: boolean;
  questionsToInvestigate: boolean;
  /** Private by default — NEVER pre-checked when sharing a recap */
  ourReflections: boolean;
}

export const DEFAULT_RECAP_SHARE_SECTIONS: WhatWeLearnedSectionSelection = {
  whatHappened: true,
  whatWeLearned: true,
  nasiha: true,
  practicalActions: true,
  questionsToInvestigate: true,
  ourReflections: false,
};

export function mapRoomItemTypeToCategory(
  itemType: RoomSharedItemType
): RoomKnowledgeCategory {
  switch (itemType) {
    case 'what_we_learned':
      return 'learned';
    case 'note':
    case 'reflection':
      return 'notes';
    case 'ai_explanation':
    case 'term':
    case 'reference':
      return 'explanations';
    case 'flashcard_deck':
    case 'comprehension_set':
      return 'revision';
  }
}

export function mapVaultSourceTypeToRoomItemType(
  sourceType: KnowledgeSourceType
): RoomSharedItemType {
  switch (sourceType) {
    case 'explanation':
      return 'ai_explanation';
    case 'note':
      return 'note';
    case 'reflection':
      return 'reflection';
    case 'recap':
      return 'what_we_learned';
    case 'term':
      return 'term';
    case 'reference':
      return 'reference';
  }
}

export function defaultProvenanceLabelForItemType(
  itemType: RoomSharedItemType
): string {
  switch (itemType) {
    case 'note':
      return 'SHARED NOTE';
    case 'reflection':
      return 'SHARED REFLECTION';
    case 'ai_explanation':
      return 'SHARED AI EXPLANATION';
    case 'what_we_learned':
      return 'WHAT WE LEARNED';
    case 'term':
      return 'SHARED TERM';
    case 'reference':
      return 'SHARED REFERENCE';
    case 'flashcard_deck':
      return 'SHARED FLASHCARD DECK';
    case 'comprehension_set':
      return 'SHARED COMPREHENSION SET';
  }
}

export function buildWhatWeLearnedShareBody(
  recap: LearningRecapRecord,
  selection: WhatWeLearnedSectionSelection
): string {
  const parts: string[] = [];
  if (selection.whatHappened && recap.whatHappened.trim()) {
    parts.push(`### What Happened\n${recap.whatHappened.trim()}`);
  }
  if (selection.whatWeLearned && recap.whatWeLearned.trim()) {
    parts.push(`### What We Learned\n${recap.whatWeLearned.trim()}`);
  }
  if (selection.nasiha && recap.nasiha.trim()) {
    parts.push(`### Nasiha (Suggested Reflection)\n${recap.nasiha.trim()}`);
  }
  if (selection.practicalActions && recap.practicalActions.trim()) {
    parts.push(`### Practical Actions (Possible Steps)\n${recap.practicalActions.trim()}`);
  }
  if (selection.questionsToInvestigate && recap.questionsToInvestigate.trim()) {
    parts.push(`### Questions to Investigate\n${recap.questionsToInvestigate.trim()}`);
  }
  if (selection.ourReflections && recap.ourReflections.trim()) {
    parts.push(`### Shared Personal Reflection\n${recap.ourReflections.trim()}`);
  }
  return parts.join('\n\n');
}

export function serializeRevisionSetPayload(
  payload: SharedRevisionSetPayload
): string {
  return JSON.stringify({
    cards: payload.cards
      .map((c) => ({
        question: c.question.trim(),
        answer: c.answer.trim(),
        cardType: c.cardType === 'comprehension' ? 'comprehension' : 'flashcard',
      }))
      .filter((c) => c.question.length > 0 && c.answer.length > 0),
    sourceTitle: payload.sourceTitle?.trim() || null,
    provenanceLabel: payload.provenanceLabel?.trim() || null,
  });
}

export function parseRevisionSetPayload(rawBody: string): SharedRevisionSetPayload | null {
  try {
    const parsed = JSON.parse(rawBody) as {
      cards?: unknown;
      sourceTitle?: unknown;
      provenanceLabel?: unknown;
    };
    if (!parsed || !Array.isArray(parsed.cards)) return null;
    const cards: SharedRevisionCard[] = [];
    for (const c of parsed.cards) {
      if (!c || typeof c !== 'object') continue;
      const obj = c as Record<string, unknown>;
      const question = typeof obj.question === 'string' ? obj.question.trim() : '';
      const answer = typeof obj.answer === 'string' ? obj.answer.trim() : '';
      if (!question || !answer) continue;
      cards.push({
        question,
        answer,
        cardType: obj.cardType === 'comprehension' ? 'comprehension' : 'flashcard',
      });
    }
    if (cards.length === 0) return null;
    return {
      cards,
      sourceTitle: typeof parsed.sourceTitle === 'string' ? parsed.sourceTitle : null,
      provenanceLabel:
        typeof parsed.provenanceLabel === 'string' ? parsed.provenanceLabel : null,
    };
  } catch {
    return null;
  }
}

/**
 * Deterministic normalized content hash to prevent accidental duplicate
 * publishing of the same content into the same room by the same author.
 */
export async function computeShareSourceDigest(params: {
  roomId: string;
  itemType: RoomSharedItemType;
  title: string;
  body: string;
}): Promise<string> {
  const normalized = [
    params.roomId.trim().toLowerCase(),
    params.itemType,
    params.title.trim().replace(/\s+/g, ' ').toLowerCase(),
    params.body.trim().replace(/\s+/g, ' '),
  ].join('|');

  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, normalized);
}

export interface RoomKnowledgeCounts {
  learned: number;
  notes: number;
  explanations: number;
  revision: number;
  total: number;
}

export function computeRoomKnowledgeCounts(
  sharedItems: readonly RoomSharedItem[],
  recaps: readonly RoomSessionRecap[]
): RoomKnowledgeCounts {
  let learned = recaps.length;
  let notes = 0;
  let explanations = 0;
  let revision = 0;

  for (const item of sharedItems) {
    const cat = mapRoomItemTypeToCategory(item.itemType);
    if (cat === 'learned') learned += 1;
    else if (cat === 'notes') notes += 1;
    else if (cat === 'explanations') explanations += 1;
    else revision += 1;
  }

  return {
    learned,
    notes,
    explanations,
    revision,
    total: learned + notes + explanations + revision,
  };
}

export function filterRoomSharedItems(
  items: readonly RoomSharedItem[],
  criteria: {
    category: RoomKnowledgeCategory;
    collectionId?: string | 'all';
    language?: BookLanguage | 'all';
    query?: string;
  }
): RoomSharedItem[] {
  const q = (criteria.query ?? '').trim().toLowerCase();
  return items.filter((item) => {
    if (mapRoomItemTypeToCategory(item.itemType) !== criteria.category) {
      return false;
    }
    if (
      criteria.collectionId &&
      criteria.collectionId !== 'all' &&
      item.collectionId !== criteria.collectionId
    ) {
      return false;
    }
    if (criteria.language && criteria.language !== 'all' && item.language !== criteria.language) {
      return false;
    }
    if (q) {
      const hay = [
        item.title,
        item.body,
        item.authorName,
        item.bookTitle ?? '',
        item.chapterLabel ?? '',
        item.provenanceLabel,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function filterRoomRecaps(
  recaps: readonly RoomSessionRecap[],
  query: string
): RoomSessionRecap[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...recaps];
  return recaps.filter((r) => {
    const hay = [
      r.readingRange,
      r.summary,
      r.keyTakeaways,
      r.sharedQuestions,
      r.nextReadingPoint,
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}
