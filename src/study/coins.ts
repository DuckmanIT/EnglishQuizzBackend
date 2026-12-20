import type { StudyMode } from '../generated/prisma/enums.js';

/** Most coins one session can earn. The daily limit (env DAILY_COIN_CAP) applies on top. */
export const MAX_SESSION_COINS = 5000;

const CHOICE_COINS = 10;
/** Typed answers, by hints used: 0, 1, 2, 3. */
const TYPED_COINS = [10, 8, 6, 3];
/** Translated sentences, by hints used: 0, 1, 2, 3 or more. */
const SENTENCE_COINS = [15, 12, 8, 4];

const TYPED_MODES: StudyMode[] = [
  'TYPE_ANSWER',
  'DICTATION',
  'RHYTHM_TYPE',
  'WORD_BUILD',
];

/** Bonus per correct answer once the streak (this answer included) reaches `streak`. */
const STREAK_BONUS = [
  { streak: 10, coins: 8 },
  { streak: 5, coins: 5 },
  { streak: 3, coins: 2 },
];

/** Coins of one correct answer before the streak bonus. */
export function baseCoins(mode: StudyMode, hintsUsed: number): number {
  const hints = Math.min(Math.max(hintsUsed, 0), 3);
  if (mode === 'TRANSLATE') return SENTENCE_COINS[hints];
  if (TYPED_MODES.includes(mode)) return TYPED_COINS[hints];
  if (mode === 'PRONUNCIATION') return 0;
  return CHOICE_COINS;
}

export function streakBonus(streak: number): number {
  return STREAK_BONUS.find((step) => streak >= step.streak)?.coins ?? 0;
}

/** One answer of a session, or a MATCH timeout (`cardId` null), in the order they happened. */
export interface SessionEvent {
  id: string;
  cardId: string | null;
  mode: StudyMode;
  correct: boolean;
  /** The answer sent; "" for a MATCH pair left over when the hearts ran out. */
  answer: string | null;
  hintsUsed: number | null;
}

export interface EventResult {
  coins: number;
  /** Correct answers in a row after this event. */
  streak: number;
  /** This event decided the result of its card. */
  settles: boolean;
}

export interface SessionTally {
  events: Map<string, EventResult>;
  /** Cards with a decided result: true = right. */
  cards: Map<string, boolean>;
  /** Cards answered at least once, decided or not. */
  answered: Set<string>;
  coins: number;
  streak: number;
}

/**
 * Coins and results of a session's events. A card's first answer decides it, except in MATCH, where a
 * wrong pair can be tried again: there the first right pair or an empty answer decides it. Only a
 * deciding right answer earns coins; anything wrong breaks the streak; sentences get no streak bonus.
 */
export function tallySession(events: SessionEvent[]): SessionTally {
  const results = new Map<string, EventResult>();
  const cards = new Map<string, boolean>();
  const answered = new Set<string>();
  let streak = 0;
  let coins = 0;
  for (const event of events) {
    const { cardId } = event;
    if (cardId === null) {
      streak = 0;
      results.set(event.id, { coins: 0, streak, settles: false });
      continue;
    }
    answered.add(cardId);
    if (cards.has(cardId)) {
      results.set(event.id, { coins: 0, streak, settles: false });
      continue;
    }
    const retryable =
      event.mode === 'MATCH' && !event.correct && event.answer !== '';
    if (!event.correct) {
      streak = 0;
      if (!retryable) cards.set(cardId, false);
      results.set(event.id, { coins: 0, streak, settles: !retryable });
      continue;
    }
    streak += 1;
    cards.set(cardId, true);
    const bonus = event.mode === 'TRANSLATE' ? 0 : streakBonus(streak);
    const earned = baseCoins(event.mode, event.hintsUsed ?? 0) + bonus;
    coins += earned;
    results.set(event.id, { coins: earned, streak, settles: true });
  }
  return {
    events: results,
    cards,
    answered,
    coins: Math.min(coins, MAX_SESSION_COINS),
    streak,
  };
}
