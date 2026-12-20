import type { Prisma } from '../generated/prisma/client.js';

/**
 * The six levels of the old SRS page (GET /study/levels), numbered 1–6: level n is SRS level n − 1
 * (src/study/srs.ts). Kept until the frontend uses /study/srs/*.
 */
export const LEVELS = [
  { level: 1, minDays: 0, maxDays: 0 },
  { level: 2, minDays: 1, maxDays: 1 },
  { level: 3, minDays: 3, maxDays: 3 },
  { level: 4, minDays: 7, maxDays: 7 },
  { level: 5, minDays: 14, maxDays: 14 },
  { level: 6, minDays: 15, maxDays: null },
] as const;

export type Level = (typeof LEVELS)[number]['level'];

export function levelOf(srsLevel: number): Level {
  return (Math.min(Math.max(srsLevel, 0), 5) + 1) as Level;
}

/** Progress rows at `level`; agrees with levelOf. */
export function atLevel(level: Level): Prisma.CardProgressWhereInput {
  return { srsLevel: level - 1 };
}
