import {
  baseCoins,
  MAX_SESSION_COINS,
  streakBonus,
  tallySession,
  type SessionEvent,
} from './coins.js';

let n = 0;
const answer = (
  cardId: string,
  correct: boolean,
  extra: Partial<SessionEvent> = {},
): SessionEvent => ({
  id: `e${n++}`,
  cardId,
  mode: 'MULTIPLE_CHOICE',
  correct,
  answer: correct ? 'right' : 'wrong',
  hintsUsed: 0,
  ...extra,
});
const miss = (): SessionEvent => ({
  id: `e${n++}`,
  cardId: null,
  mode: 'MATCH',
  correct: false,
  answer: null,
  hintsUsed: null,
});
const coinsOf = (events: SessionEvent[]) => {
  const tally = tallySession(events);
  return events.map((e) => tally.events.get(e.id)?.coins);
};

describe('baseCoins', () => {
  it.each([
    ['MULTIPLE_CHOICE', 0, 10],
    ['MATCH', 0, 10],
    ['FLIP', 0, 10],
    ['TYPE_ANSWER', 0, 10],
    ['TYPE_ANSWER', 1, 8],
    ['DICTATION', 2, 6],
    ['DICTATION', 3, 3],
    ['TRANSLATE', 0, 15],
    ['TRANSLATE', 1, 12],
    ['TRANSLATE', 2, 8],
    ['TRANSLATE', 3, 4],
    ['PRONUNCIATION', 0, 0],
  ] as const)('%s with %i hints earns %i', (mode, hints, coins) => {
    expect(baseCoins(mode, hints)).toBe(coins);
  });
});

describe('streakBonus', () => {
  it.each([
    [1, 0],
    [2, 0],
    [3, 2],
    [4, 2],
    [5, 5],
    [9, 5],
    [10, 8],
    [25, 8],
  ])('streak %i adds %i', (streak, bonus) => {
    expect(streakBonus(streak)).toBe(bonus);
  });
});

describe('tallySession', () => {
  it('adds the streak bonus and resets it on a wrong answer', () => {
    const events = [
      answer('a', true),
      answer('b', true),
      answer('c', true),
      answer('d', false),
      answer('e', true),
    ];
    expect(coinsOf(events)).toEqual([10, 10, 12, 0, 10]);
    const tally = tallySession(events);
    expect(tally.coins).toBe(42);
    expect(tally.streak).toBe(1);
    expect([...tally.cards.entries()]).toEqual([
      ['a', true],
      ['b', true],
      ['c', true],
      ['d', false],
      ['e', true],
    ]);
  });

  it('gives sentences no streak bonus', () => {
    const events = ['a', 'b', 'c'].map((id) =>
      answer(id, true, { mode: 'TRANSLATE', hintsUsed: 1 }),
    );
    expect(coinsOf(events)).toEqual([12, 12, 12]);
  });

  it('only counts the first answer of a card outside MATCH', () => {
    const events = [answer('a', false), answer('a', true)];
    expect(coinsOf(events)).toEqual([0, 0]);
    expect(tallySession(events).cards.get('a')).toBe(false);
  });

  it('lets a wrong MATCH pair be tried again; an empty answer decides it wrong', () => {
    const match = { mode: 'MATCH' as const };
    const events = [
      answer('a', true, match),
      answer('b', false, match),
      answer('b', true, match),
      answer('c', false, { ...match, answer: '' }),
      answer('c', true, match),
    ];
    expect(coinsOf(events)).toEqual([10, 0, 10, 0, 0]);
    const tally = tallySession(events);
    expect(tally.cards.get('b')).toBe(true);
    expect(tally.cards.get('c')).toBe(false);
    expect(tally.answered.size).toBe(3);
  });

  it('breaks the streak on a MATCH timeout', () => {
    const events = [
      answer('a', true),
      answer('b', true),
      miss(),
      answer('c', true),
    ];
    expect(coinsOf(events)).toEqual([10, 10, 0, 10]);
    expect(tallySession([answer('a', true), miss()]).streak).toBe(0);
  });

  it('caps a session at 5000 coins', () => {
    const events = Array.from({ length: 600 }, (_, i) => answer(`c${i}`, true));
    expect(tallySession(events).coins).toBe(MAX_SESSION_COINS);
  });
});
