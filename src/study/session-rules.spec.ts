import { questionModes, sessionReward } from './session-rules.js';

describe('sessionReward', () => {
  it.each([
    ['FLIP', 5, 5],
    ['MULTIPLE_CHOICE', 20, 10],
    ['MATCH', 5, 10],
    ['TYPE_ANSWER', 50, 10],
    ['DICTATION', 5, 15],
    ['MIXED', 5, 20],
    // Short sessions: ceil(reward * n / 5)
    ['FLIP', 1, 1],
    ['DICTATION', 4, 12],
    ['MIXED', 1, 4],
    ['MIXED', 3, 12],
  ] as const)('%s with %i cards earns %i', (mode, cards, coins) => {
    expect(sessionReward(mode, cards)).toBe(coins);
  });
});

describe('questionModes', () => {
  const cards = (...isNew: boolean[]) =>
    isNew.map((value) => ({ isNew: value }));

  it('uses the session mode for every question outside MIXED', () => {
    expect(questionModes('MATCH', cards(true, false))).toEqual([
      'MATCH',
      'MATCH',
    ]);
  });

  it('MIXED alternates new and studied cards independently, never MATCH', () => {
    expect(
      questionModes(
        'MIXED',
        cards(false, true, false, true, false, false, true),
      ),
    ).toEqual([
      'MULTIPLE_CHOICE',
      'FLIP',
      'TYPE_ANSWER',
      'MULTIPLE_CHOICE',
      'DICTATION',
      'MULTIPLE_CHOICE',
      'FLIP',
    ]);
  });
});
