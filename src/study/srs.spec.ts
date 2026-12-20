import {
  intervalDays,
  isDue,
  legacySchedule,
  levelAfter,
  nextReviewAt,
} from './srs.js';

const DAY = 86_400_000;

describe('SRS levels', () => {
  it.each([
    [0, 0],
    [1, 1],
    [2, 3],
    [3, 7],
    [4, 14],
  ])('level %i waits %i days', (level, days) => {
    expect(intervalDays(level, 30)).toBe(days);
  });

  it('level 5 follows the user cycle; 0 means never again', () => {
    expect(intervalDays(5, 30)).toBe(30);
    expect(intervalDays(5, 0)).toBeNull();
    const at = new Date('2026-12-20T00:00:00Z');
    expect(nextReviewAt(5, at, 0)).toBeNull();
    expect(nextReviewAt(5, at, 15)).toEqual(new Date(at.getTime() + 15 * DAY));
    expect(nextReviewAt(2, at, 0)).toEqual(new Date(at.getTime() + 3 * DAY));
    expect(nextReviewAt(0, at, 0)).toEqual(at);
  });

  it.each([
    [0, true, 1],
    [4, true, 5],
    [5, true, 5],
    [3, false, 2],
    [1, false, 0],
    [0, false, 0],
  ])('level %i answered %s goes to %i', (level, correct, after) => {
    expect(levelAfter(level, correct)).toBe(after);
  });

  it('level 0 is always due, the others once their time has come', () => {
    const now = new Date('2026-12-20T12:00:00Z');
    const later = new Date(now.getTime() + DAY);
    expect(isDue({ srsLevel: 0, nextReviewAt: later }, now)).toBe(true);
    expect(isDue({ srsLevel: 3, nextReviewAt: now }, now)).toBe(true);
    expect(isDue({ srsLevel: 3, nextReviewAt: later }, now)).toBe(false);
    expect(isDue({ srsLevel: 5, nextReviewAt: null }, now)).toBe(false);
  });

  it('derives the deprecated FSRS-style fields', () => {
    const at = new Date('2026-12-20T00:00:00Z');
    expect(legacySchedule(null, 0)).toEqual({
      state: 'NEW',
      due: null,
      scheduledDays: 0,
    });
    expect(legacySchedule({ srsLevel: 0, nextReviewAt: at }, 0)).toEqual({
      state: 'LEARNING',
      due: at,
      scheduledDays: 0,
    });
    expect(
      legacySchedule(
        { srsLevel: 5, nextReviewAt: null },
        0,
      ).due?.getUTCFullYear(),
    ).toBe(9999);
    expect(
      legacySchedule({ srsLevel: 3, nextReviewAt: at }, 0).scheduledDays,
    ).toBe(7);
  });
});
