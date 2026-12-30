import {
  describeInterval,
  isCardDue,
  scheduleNextReview,
} from '@/features/knowledge/spacedRepetition';

describe('Phase 5 transparent spaced repetition scheduler', () => {
  const baseNow = Date.parse('2026-12-30T12:00:00Z');
  const freshCard = { reps: 0, lapses: 0, easeFactor: 2.5, intervalDays: 0 };

  it('schedules Again gently for 10 minutes later and floors ease factor at 1.3', () => {
    const lowEaseCard = { reps: 3, lapses: 1, easeFactor: 1.35, intervalDays: 10 };
    const result = scheduleNextReview(lowEaseCard, 'again', baseNow);
    expect(result.reps).toBe(0);
    expect(result.lapses).toBe(2);
    expect(result.easeFactor).toBe(1.3);
    expect(result.intervalDays).toBe(0);
    expect(Date.parse(result.nextReviewAt) - baseNow).toBe(10 * 60 * 1000);
    expect(describeInterval(result.intervalDays)).toBe('Later today');
  });

  it('advances intervals progressively for Hard, Good, and Easy', () => {
    const good1 = scheduleNextReview(freshCard, 'good', baseNow);
    expect(good1.reps).toBe(1);
    expect(good1.intervalDays).toBe(1);

    const good2 = scheduleNextReview(good1, 'good', baseNow);
    expect(good2.reps).toBe(2);
    expect(good2.intervalDays).toBe(3);

    const good3 = scheduleNextReview(good2, 'good', baseNow);
    expect(good3.reps).toBe(3);
    expect(good3.intervalDays).toBeGreaterThan(good2.intervalDays);

    const hard1 = scheduleNextReview(freshCard, 'hard', baseNow);
    expect(hard1.intervalDays).toBe(1);
    expect(hard1.easeFactor).toBeLessThan(2.5);

    const easy1 = scheduleNextReview(freshCard, 'easy', baseNow);
    expect(easy1.intervalDays).toBe(4);
    expect(easy1.easeFactor).toBeGreaterThan(2.5);
  });

  it('detects due cards accurately without relying on streaks', () => {
    expect(isCardDue({ nextReviewAt: '2026-12-30T11:59:59Z' }, baseNow)).toBe(true);
    expect(isCardDue({ nextReviewAt: '2026-12-30T12:00:00Z' }, baseNow)).toBe(true);
    expect(isCardDue({ nextReviewAt: '2026-12-31T12:00:00Z' }, baseNow)).toBe(false);
    expect(isCardDue({ nextReviewAt: 'invalid-date' }, baseNow)).toBe(true);
  });
});
