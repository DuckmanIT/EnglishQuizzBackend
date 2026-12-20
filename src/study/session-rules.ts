import type { SessionMode, StudyMode } from '../generated/prisma/enums.js';
import { lettersOf } from './hints.js';

/** Coins for a finished session, per mode. */
export const SESSION_REWARD: Record<SessionMode, number> = {
  FLIP: 5,
  MULTIPLE_CHOICE: 10,
  MATCH: 10,
  TYPE_ANSWER: 10,
  DICTATION: 15,
  MIXED: 20,
  RHYTHM_TYPE: 10,
  QUICK_CHOICE: 10,
  WORD_BUILD: 15,
  TRANSLATE: 20,
  PRONUNCIATION: 10,
};

/** Games with a score, which may also end before every card is answered. */
export const SCORED_MODES: SessionMode[] = [
  'RHYTHM_TYPE',
  'QUICK_CHOICE',
  'WORD_BUILD',
];

/** The learner sees the word or its sentence, so the answer says nothing about memory: no rescheduling. */
export const NO_RECALL_MODES: SessionMode[] = [
  'RHYTHM_TYPE',
  'TRANSLATE',
  'PRONUNCIATION',
];

/** Modes played on every word in scope by default, and never part of MIXED. */
export const SPECIAL_MODES: SessionMode[] = [
  ...SCORED_MODES,
  'TRANSLATE',
  'PRONUNCIATION',
];

/** Modes with hints from POST /study/hints. */
export const HINT_MODES: SessionMode[] = [
  'TYPE_ANSWER',
  'DICTATION',
  'TRANSLATE',
];

/** Sessions shorter than this earn a proportional share of the reward. */
export const FULL_REWARD_CARDS = 5;

/** Most coins all free-practice sessions of one local day can earn together. */
export const PRACTICE_DAILY_COINS = 100;

export function sessionReward(mode: SessionMode, cardCount: number): number {
  const full = SESSION_REWARD[mode];
  return cardCount >= FULL_REWARD_CARDS
    ? full
    : Math.ceil((full * cardCount) / FULL_REWARD_CARDS);
}

const BASE_POINTS = 100;
const SPEED_BONUS = 50;
const SPEED_LIMIT_MS = 10_000;
const COMBO_BONUS = 10;
const MAX_COMBO = 5;

/** Points of one answer in a scored game; `combo` = correct answers in a row just before it. */
export function answerPoints(
  correct: boolean,
  durationMs: number | undefined,
  combo: number,
): number {
  if (!correct) return 0;
  const speed = Math.max(
    1 - (durationMs ?? SPEED_LIMIT_MS) / SPEED_LIMIT_MS,
    0,
  );
  return (
    BASE_POINTS +
    Math.round(SPEED_BONUS * speed) +
    COMBO_BONUS * Math.min(combo, MAX_COMBO)
  );
}

/** The first answer to each card; `logs` must be in the order they were given. */
export function firstAnswers<T extends { cardId: string }>(
  logs: T[],
): Map<string, T> {
  const first = new Map<string, T>();
  for (const log of logs) {
    if (!first.has(log.cardId)) first.set(log.cardId, log);
  }
  return first;
}

/** Correct answers in a row at the end of the list. */
export function comboAfter(answers: { correct: boolean }[]): number {
  const lastWrong = answers.map(({ correct }) => correct).lastIndexOf(false);
  return answers.length - 1 - lastWrong;
}

const BUILD_LETTERS = { min: 3, max: 20 };

/** Whether a card has what the mode needs. */
export function fitsMode(
  mode: SessionMode,
  card: { term: string; example: string | null; exampleTrans: string | null },
): boolean {
  switch (mode) {
    case 'WORD_BUILD': {
      const count = lettersOf(card.term).length;
      return count >= BUILD_LETTERS.min && count <= BUILD_LETTERS.max;
    }
    case 'TRANSLATE':
      return !!card.example && !!card.exampleTrans;
    default:
      return true;
  }
}

// New cards get recognition only: typing a word you have never seen would just be a wrong answer.
const MIXED_NEW: StudyMode[] = ['FLIP', 'MULTIPLE_CHOICE'];
const MIXED_STUDIED: StudyMode[] = [
  'MULTIPLE_CHOICE',
  'TYPE_ANSWER',
  'DICTATION',
];

/** The study mode of each question. MIXED alternates, separately for new and studied cards. */
export function questionModes(
  mode: SessionMode,
  cards: { isNew: boolean }[],
): StudyMode[] {
  if (mode !== 'MIXED') return cards.map(() => mode);
  let fresh = 0;
  let studied = 0;
  return cards.map(({ isNew }) =>
    isNew
      ? MIXED_NEW[fresh++ % MIXED_NEW.length]
      : MIXED_STUDIED[studied++ % MIXED_STUDIED.length],
  );
}

/** Words of a scope that a session left out, by reason. */
export interface LeftOut {
  total: number;
  notDue: number;
  dailyNewLimit: number;
  sessionLimit: number;
}

/**
 * Why words of a QUEUE scope are not in the session: studied ones not due yet, new ones over today's
 * allowance, and the rest (due or new) over the session limit.
 */
export function queueLeftOut(counts: {
  dueCount: number;
  dueTaken: number;
  studiedCount: number;
  newTotal: number;
  newTaken: number;
  newRemainingToday: number;
}): LeftOut {
  const notDue = Math.max(counts.studiedCount - counts.dueCount, 0);
  const dailyNewLimit = Math.max(counts.newTotal - counts.newRemainingToday, 0);
  const sessionLimit = Math.max(
    counts.dueCount -
      counts.dueTaken +
      (counts.newTotal - dailyNewLimit - counts.newTaken),
    0,
  );
  return {
    total: notDue + dailyNewLimit + sessionLimit,
    notDue,
    dailyNewLimit,
    sessionLimit,
  };
}
