import type { SessionMode, StudyMode } from '../generated/prisma/enums.js';
import type { SrsType } from './dto/study.dto.js';
import { normalizeAnswer } from './answer-check.js';
import { lettersOf } from './hints.js';

/** Games with a score, which may also end before every card is answered. */
export const SCORED_MODES: SessionMode[] = [
  'RHYTHM_TYPE',
  'QUICK_CHOICE',
  'WORD_BUILD',
];

/** The learner sees the word or its sentence, so the answer says nothing about memory. */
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

/** Sessions with fewer cards don't count for the best accuracy of the practice stats. */
export const FULL_REWARD_CARDS = 5;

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

/** Most pairs on one MATCH board. */
export const MATCH_BOARD_SIZE = 8;

/**
 * Splits MATCH cards into boards of at most 8, in order (shuffle first for a new session): each card
 * goes to the first board with room and no card of the same term or definition, else the first with
 * room. 20 cards give 8 / 8 / 4.
 */
export function matchBoards<T extends { term: string; definition: string }>(
  cards: T[],
): T[][] {
  const count = Math.ceil(cards.length / MATCH_BOARD_SIZE);
  const boards: T[][] = Array.from({ length: count }, () => []);
  const clashes = (board: T[], card: T) =>
    board.some(
      (other) =>
        normalizeAnswer(other.term) === normalizeAnswer(card.term) ||
        normalizeAnswer(other.definition) === normalizeAnswer(card.definition),
    );
  for (const card of cards) {
    const open = boards.filter((board) => board.length < MATCH_BOARD_SIZE);
    const board = open.find((b) => !clashes(b, card)) ?? open[0];
    board.push(card);
  }
  return boards.filter((board) => board.length > 0);
}

/** Question type per step 0→1, 1→2, 2→3, 3→4, 4→5. */
export const DEFAULT_STEP_TYPES: SrsType[] = [
  'QUIZ',
  'QUIZ',
  'TYPE',
  'LISTEN',
  'LISTEN',
];

/** Fewer words than this make the whole SRS review flashcards. */
export const MIN_QUIZ_WORDS = 4;

const SRS_TYPE_MODE: Record<SrsType, StudyMode> = {
  CARD: 'FLIP',
  QUIZ: 'MULTIPLE_CHOICE',
  CONTEXT: 'MULTIPLE_CHOICE',
  TYPE: 'TYPE_ANSWER',
  LISTEN: 'DICTATION',
};

/**
 * The question of each word of an SRS review, from the step of its level (level 5 uses step 4→5).
 * Under 4 words, or with any step on CARD, the whole review is flashcards. CONTEXT needs a context
 * sentence, else it is QUIZ.
 */
export function srsQuestionTypes(
  words: { srsLevel: number; hasContext: boolean }[],
  stepTypes: SrsType[] = DEFAULT_STEP_TYPES,
): { allCards: boolean; types: SrsType[]; modes: StudyMode[] } {
  const allCards = words.length < MIN_QUIZ_WORDS || stepTypes.includes('CARD');
  const types = words.map(({ srsLevel, hasContext }): SrsType => {
    if (allCards) return 'CARD';
    const type = stepTypes[Math.min(Math.max(srsLevel, 0), 4)];
    return type === 'CONTEXT' && !hasContext ? 'QUIZ' : type;
  });
  return { allCards, types, modes: types.map((type) => SRS_TYPE_MODE[type]) };
}
