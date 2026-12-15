import type { Prisma } from '../generated/prisma/client.js';
import type { CardState } from '../generated/prisma/enums.js';

/**
 * The six memory levels, read from the FSRS state: level 1 is (re)learning, the others are in review
 * with an interval in this range of days. Levels 5 and 6 together are the "mature" cards of the stats.
 */
export const LEVELS = [
  { level: 1, minDays: 0, maxDays: 0 },
  { level: 2, minDays: 1, maxDays: 3 },
  { level: 3, minDays: 4, maxDays: 9 },
  { level: 4, minDays: 10, maxDays: 20 },
  { level: 5, minDays: 21, maxDays: 59 },
  { level: 6, minDays: 60, maxDays: null },
] as const;

export type Level = (typeof LEVELS)[number]['level'];

export function levelOf(state: CardState, scheduledDays: number): Level {
  if (state !== 'REVIEW') return 1;
  return (
    LEVELS.slice(1).find(
      ({ maxDays }) => maxDays === null || scheduledDays <= maxDays,
    )?.level ?? 6
  );
}

/** Progress rows at `level`; agrees with levelOf. */
export function atLevel(level: Level): Prisma.CardProgressWhereInput {
  if (level === 1) return { state: { in: ['LEARNING', 'RELEARNING'] } };
  const { minDays, maxDays } = LEVELS[level - 1];
  return {
    state: 'REVIEW',
    scheduledDays: {
      gte: level === 2 ? undefined : minDays,
      lte: maxDays ?? undefined,
    },
  };
}
