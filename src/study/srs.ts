import { Prisma } from '../generated/prisma/client.js';
import type { CardState } from '../generated/prisma/enums.js';

/**
 * SRS levels 0–5, like luyentu.com. A word enters at level 0; in an SRS review a right answer moves it
 * up one level and a wrong one down one. Each level waits this many days before the next review.
 * Level 5 waits the user's own cycle (`level5Days`); 0 there means "learned", never due again.
 */
export const SRS_LEVELS = [0, 1, 2, 3, 4, 5] as const;
export type SrsLevel = (typeof SRS_LEVELS)[number];
export const MAX_SRS_LEVEL = 5;

const INTERVAL_DAYS = [0, 1, 3, 7, 14] as const;

/** Choices for the level-5 review cycle, in days. */
export const LEVEL5_REVIEW_DAYS = [0, 15, 30, 45, 60] as const;
export const DEFAULT_LEVEL5_DAYS = 0;

/** Words at this level or above get no hints in an SRS review. */
export const SRS_NO_HINT_LEVEL = 3;

const DAY_MS = 86_400_000;

/** Days to wait at `level`; null = never (level 5 with a cycle of 0). */
export function intervalDays(level: number, level5Days: number): number | null {
  if (level >= MAX_SRS_LEVEL) return level5Days > 0 ? level5Days : null;
  return INTERVAL_DAYS[Math.max(level, 0)];
}

/** When a word reaching `level` at `at` is next due; null = never. */
export function nextReviewAt(
  level: number,
  at: Date,
  level5Days: number,
): Date | null {
  const days = intervalDays(level, level5Days);
  return days === null ? null : new Date(at.getTime() + days * DAY_MS);
}

/** The level after an SRS review answer: one up when right, one down when wrong, within 0–5. */
export function levelAfter(level: number, correct: boolean): number {
  return Math.min(Math.max(level + (correct ? 1 : -1), 0), MAX_SRS_LEVEL);
}

/** Level 0 is always due; the others once their review time has come. */
export function isDue(
  progress: { srsLevel: number; nextReviewAt: Date | null },
  now: Date,
): boolean {
  return (
    progress.srsLevel === 0 ||
    (progress.nextReviewAt !== null && progress.nextReviewAt <= now)
  );
}

/** isDue as a database filter. */
export function dueWhere(now: Date): Prisma.CardProgressWhereInput {
  return { OR: [{ srsLevel: 0 }, { nextReviewAt: { lte: now } }] };
}

/** isDue as SQL, for a CardProgress aliased `alias`. */
export function dueSql(alias: string, now: Date): Prisma.Sql {
  const a = Prisma.raw(`"${alias}"`);
  return Prisma.sql`(${a}."srsLevel" = 0 OR ${a}."nextReviewAt" <= ${now})`;
}

/** A level as the "mastered" words of the stats: level 5. */
export const MASTERED_LEVEL = MAX_SRS_LEVEL;

/** Far-future date standing in for "never due" in the deprecated `due` fields. */
export const NEVER_DUE = new Date('9999-12-31T00:00:00.000Z');

/** The deprecated FSRS-style fields some clients still read, derived from the SRS level. */
export function legacySchedule(
  progress: { srsLevel: number; nextReviewAt: Date | null } | null,
  level5Days: number,
): { state: CardState; due: Date | null; scheduledDays: number } {
  if (!progress) return { state: 'NEW', due: null, scheduledDays: 0 };
  return {
    state: progress.srsLevel === 0 ? 'LEARNING' : 'REVIEW',
    due: progress.nextReviewAt ?? NEVER_DUE,
    scheduledDays: intervalDays(progress.srsLevel, level5Days) ?? 0,
  };
}
