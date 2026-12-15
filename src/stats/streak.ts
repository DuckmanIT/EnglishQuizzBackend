import { addDays, daysBetween } from '../study/day.js';

/** Days a streak shield lasts, counting the day it was bought. */
export const SHIELD_DAYS = 14;

export interface Streaks {
  /** Consecutive study days ending today, or yesterday if today has no reviews yet. */
  current: number;
  longest: number;
}

export interface Shield {
  startsOn: string;
  /** Last day it protects. */
  endsOn: string;
  /** The missed day it covered; null while unused. */
  usedOn: string | null;
}

/**
 * @param studyDays distinct local dates ("YYYY-MM-DD") with at least one review, ascending
 * @param today the user's local date
 * @param shieldedDays missed days that don't break the streak, and don't lengthen it either
 */
export function computeStreaks(
  studyDays: string[],
  today: string,
  shieldedDays: string[] = [],
): Streaks {
  const shielded = new Set(shieldedDays);
  let longest = 0;
  let run = 0;
  let previous: string | undefined;
  for (const day of [...studyDays, ...shieldedDays].sort()) {
    if (!previous || daysBetween(previous, day) !== 1) run = 0;
    if (!shielded.has(day)) run++;
    longest = Math.max(longest, run);
    previous = day;
  }

  // The streak is still alive if the last study or shielded day is today or yesterday.
  const alive = previous === today || previous === addDays(today, -1);
  return { current: alive ? run : 0, longest };
}

/**
 * Works out which missed day each shield covered: the first one from the day it was bought,
 * within SHIELD_DAYS. Today never counts as missed, because it isn't over yet.
 *
 * @param boughtOn local dates on which shields were bought, ascending
 */
export function resolveShields(
  boughtOn: string[],
  studyDays: string[],
  today: string,
): Shield[] {
  const kept = new Set(studyDays); // studied, or covered by an earlier shield
  return boughtOn.map((startsOn) => {
    const days = Array.from({ length: SHIELD_DAYS }, (_, i) =>
      addDays(startsOn, i),
    );
    const usedOn = days.find((day) => day < today && !kept.has(day)) ?? null;
    if (usedOn) kept.add(usedOn);
    return { startsOn, endsOn: days[SHIELD_DAYS - 1], usedOn };
  });
}

/** The shield that would still cover a missed day, if any. */
export function activeShield(
  shields: Shield[],
  today: string,
): Shield | undefined {
  return shields.find((shield) => !shield.usedOn && today <= shield.endsOn);
}
