import {
  answerPoints,
  comboAfter,
  firstAnswers,
  fitsMode,
  questionModes,
  queueLeftOut,
  sessionReward,
} from './session-rules.js';

describe('answerPoints', () => {
  it.each([
    [true, 0, 0, 150],
    [true, 5000, 0, 125],
    [true, 10_000, 0, 100],
    [true, 60_000, 0, 100],
    [true, undefined, 0, 100],
    [true, undefined, 3, 130],
    [true, 0, 9, 200],
    [false, 0, 5, 0],
  ])('correct %s in %s ms after %i in a row: %i', (ok, ms, combo, points) => {
    expect(answerPoints(ok, ms, combo)).toBe(points);
  });
});

describe('comboAfter', () => {
  it.each([
    ['', 0],
    ['+', 1],
    ['-', 0],
    ['++-++', 2],
    ['+++-', 0],
  ])('"%s": %i', (answers, combo) => {
    expect(comboAfter([...answers].map((a) => ({ correct: a === '+' })))).toBe(
      combo,
    );
  });
});

describe('firstAnswers', () => {
  it('ignores later answers to the same card', () => {
    const logs = [
      { cardId: 'a', correct: false },
      { cardId: 'b', correct: true },
      { cardId: 'a', correct: true },
    ];
    expect([...firstAnswers(logs).values()]).toEqual([logs[0], logs[1]]);
  });
});

describe('fitsMode', () => {
  const card = (
    term: string,
    example: string | null = null,
    exampleTrans: string | null = null,
  ) => ({ term, example, exampleTrans });

  it('WORD_BUILD needs 3 to 20 letters', () => {
    expect(fitsMode('WORD_BUILD', card('go'))).toBe(false);
    expect(fitsMode('WORD_BUILD', card('a-b c'))).toBe(true);
    expect(fitsMode('WORD_BUILD', card('x'.repeat(20)))).toBe(true);
    expect(fitsMode('WORD_BUILD', card('x'.repeat(21)))).toBe(false);
  });

  it('TRANSLATE needs an example and its translation', () => {
    expect(fitsMode('TRANSLATE', card('a', 'An a.', 'Một a.'))).toBe(true);
    expect(fitsMode('TRANSLATE', card('a', 'An a.'))).toBe(false);
    expect(fitsMode('TRANSLATE', card('a', '', 'Một a.'))).toBe(false);
    expect(fitsMode('FLIP', card('a'))).toBe(true);
  });
});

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

describe('queueLeftOut', () => {
  const counts = {
    dueCount: 0,
    dueTaken: 0,
    studiedCount: 0,
    newTotal: 0,
    newTaken: 0,
    newRemainingToday: 20,
  };

  it('a new deck of 23 words with 20 new words allowed a day', () => {
    expect(queueLeftOut({ ...counts, newTotal: 23, newTaken: 20 })).toEqual({
      total: 3,
      notDue: 0,
      dailyNewLimit: 3,
      sessionLimit: 0,
    });
  });

  it('blames the session limit for due and allowed new words that did not fit', () => {
    expect(
      queueLeftOut({
        dueCount: 30,
        dueTaken: 20,
        studiedCount: 40,
        newTotal: 5,
        newTaken: 0,
        newRemainingToday: 3,
      }),
    ).toEqual({ total: 25, notDue: 10, dailyNewLimit: 2, sessionLimit: 13 });
  });

  it('is all zero when everything fits', () => {
    expect(
      queueLeftOut({ ...counts, dueCount: 2, dueTaken: 2, studiedCount: 2 }),
    ).toEqual({ total: 0, notDue: 0, dailyNewLimit: 0, sessionLimit: 0 });
  });
});
