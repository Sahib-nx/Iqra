import type { FlashcardRecord, ReviewRating } from './types';

export interface ReviewScheduleResult {
  difficulty: ReviewRating;
  reps: number;
  lapses: number;
  easeFactor: number;
  intervalDays: number;
  nextReviewAt: string;
  lastReviewedAt: string;
}

const MIN_EASE_FACTOR = 1.3;
const MAX_INTERVAL_DAYS = 365;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Simple, transparent SM-2–inspired spaced repetition scheduler (Spec §3.6).
 * - Calm scheduling with NO streak pressure, NO public ranking, NO penalties.
 * - Pure & deterministic for unit testing (`nowMs` parameter).
 */
export function scheduleNextReview(
  card: Pick<FlashcardRecord, 'reps' | 'lapses' | 'easeFactor' | 'intervalDays'>,
  rating: ReviewRating,
  nowMs: number = Date.now()
): ReviewScheduleResult {
  let ease = Number.isFinite(card.easeFactor) ? Math.max(MIN_EASE_FACTOR, card.easeFactor) : 2.5;
  let reps = Math.max(0, Math.floor(card.reps));
  let lapses = Math.max(0, Math.floor(card.lapses));
  let intervalDays = Math.max(0, Math.floor(card.intervalDays));
  let nextDelayMs = MS_PER_DAY;

  if (rating === 'again') {
    reps = 0;
    lapses += 1;
    ease = Math.max(MIN_EASE_FACTOR, Number((ease - 0.2).toFixed(2)));
    intervalDays = 0;
    // Revisit gently later in the same session (10 minutes)
    nextDelayMs = 10 * 60 * 1000;
  } else if (rating === 'hard') {
    ease = Math.max(MIN_EASE_FACTOR, Number((ease - 0.15).toFixed(2)));
    intervalDays =
      reps === 0 ? 1 : Math.min(MAX_INTERVAL_DAYS, Math.max(1, Math.round(intervalDays * 1.2)));
    reps += 1;
    nextDelayMs = intervalDays * MS_PER_DAY;
  } else if (rating === 'good') {
    if (reps === 0) {
      intervalDays = 1;
    } else if (reps === 1) {
      intervalDays = 3;
    } else {
      intervalDays = Math.min(MAX_INTERVAL_DAYS, Math.max(2, Math.round(intervalDays * ease)));
    }
    reps += 1;
    nextDelayMs = intervalDays * MS_PER_DAY;
  } else {
    // easy
    ease = Number((ease + 0.15).toFixed(2));
    if (reps === 0) {
      intervalDays = 4;
    } else {
      intervalDays = Math.min(
        MAX_INTERVAL_DAYS,
        Math.max(4, Math.round(intervalDays * ease * 1.3))
      );
    }
    reps += 1;
    nextDelayMs = intervalDays * MS_PER_DAY;
  }

  return {
    difficulty: rating,
    reps,
    lapses,
    easeFactor: ease,
    intervalDays,
    nextReviewAt: new Date(nowMs + nextDelayMs).toISOString(),
    lastReviewedAt: new Date(nowMs).toISOString(),
  };
}

export function isCardDue(card: Pick<FlashcardRecord, 'nextReviewAt'>, nowMs: number = Date.now()): boolean {
  const dueMs = Date.parse(card.nextReviewAt);
  if (!Number.isFinite(dueMs)) return true;
  return dueMs <= nowMs;
}

export function describeInterval(days: number): string {
  if (days <= 0) return 'Later today';
  if (days === 1) return '1 day';
  return `${days} days`;
}
