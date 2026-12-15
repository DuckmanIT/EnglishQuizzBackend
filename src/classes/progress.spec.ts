import { toProgress } from './progress.js';

const DUE = new Date('2026-12-20T16:59:59Z');
const BEFORE = new Date('2026-12-19T00:00:00Z');
const AFTER = new Date('2026-12-21T00:00:00Z');

const counts = (
  studiedCount: number,
  cardCount: number,
  lastFirstStudiedAt: Date | null = null,
) => ({ cardCount, studiedCount, masteredCount: 0, lastFirstStudiedAt });

describe('toProgress', () => {
  it('rounds down, so 100% means every card', () => {
    const result = toProgress(counts(199, 200, BEFORE), null, BEFORE);
    expect(result).toMatchObject({
      progressPercent: 99,
      isCompleted: false,
      completedAt: null,
      isLate: false,
    });
  });

  it('is late while incomplete only after the deadline', () => {
    expect(toProgress(counts(1, 2, BEFORE), DUE, BEFORE).isLate).toBe(false);
    expect(toProgress(counts(1, 2, BEFORE), DUE, DUE).isLate).toBe(false);
    expect(toProgress(counts(1, 2, BEFORE), DUE, AFTER).isLate).toBe(true);
  });

  it('judges a completed assignment by when it was completed, not by now', () => {
    expect(toProgress(counts(2, 2, BEFORE), DUE, AFTER)).toMatchObject({
      progressPercent: 100,
      isCompleted: true,
      completedAt: BEFORE,
      isLate: false,
    });
    expect(toProgress(counts(2, 2, AFTER), DUE, AFTER).isLate).toBe(true);
    expect(toProgress(counts(2, 2, AFTER), null, AFTER).isLate).toBe(false);
  });

  it('never completes an empty deck', () => {
    expect(toProgress(counts(0, 0), null, AFTER)).toMatchObject({
      progressPercent: 0,
      isCompleted: false,
    });
  });
});
