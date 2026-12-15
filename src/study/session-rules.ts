import type { SessionMode, StudyMode } from '../generated/prisma/enums.js';

/** Coins for a finished session, per mode. */
export const SESSION_REWARD: Record<SessionMode, number> = {
  FLIP: 5,
  MULTIPLE_CHOICE: 10,
  MATCH: 10,
  TYPE_ANSWER: 10,
  DICTATION: 15,
  MIXED: 20,
};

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
