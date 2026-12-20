import {
  answerPoints,
  comboAfter,
  firstAnswers,
  fitsMode,
  questionModes,
  matchBoards,
  queueLeftOut,
  srsQuestionTypes,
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

describe('matchBoards', () => {
  const card = (n: number) => ({ term: `w${n}`, definition: `d${n}` });

  it('splits 20 cards into 8 / 8 / 4, keeping the order', () => {
    const cards = Array.from({ length: 20 }, (_, i) => card(i));
    const boards = matchBoards(cards);
    expect(boards.map((b) => b.length)).toEqual([8, 8, 4]);
    expect(boards.flat()).toEqual(cards);
  });

  it('keeps two cards with the same term or definition apart when it can', () => {
    const cards = [
      { term: 'bank', definition: 'ngân hàng' },
      { term: 'Bank', definition: 'bờ sông' },
      ...Array.from({ length: 7 }, (_, i) => card(i)),
      { term: 'x', definition: 'Ngân hàng' },
    ];
    const boards = matchBoards(cards);
    expect(boards.map((b) => b.length)).toEqual([8, 2]);
    expect(
      boards[0].filter((c) => c.term.toLowerCase() === 'bank'),
    ).toHaveLength(1);
    expect(boards[0].some((c) => c.term === 'x')).toBe(false);
  });

  it('returns no board for no card', () => {
    expect(matchBoards([])).toEqual([]);
  });
});

describe('srsQuestionTypes', () => {
  const words = (...levels: number[]) =>
    levels.map((srsLevel) => ({ srsLevel, hasContext: true }));

  it('uses the step of each level, level 5 taking step 4→5', () => {
    expect(srsQuestionTypes(words(0, 1, 2, 3, 4, 5))).toEqual({
      allCards: false,
      types: ['QUIZ', 'QUIZ', 'TYPE', 'LISTEN', 'LISTEN', 'LISTEN'],
      modes: [
        'MULTIPLE_CHOICE',
        'MULTIPLE_CHOICE',
        'TYPE_ANSWER',
        'DICTATION',
        'DICTATION',
        'DICTATION',
      ],
    });
  });

  it('makes the whole review flashcards under 4 words or with a CARD step', () => {
    expect(srsQuestionTypes(words(0, 2, 3)).modes).toEqual([
      'FLIP',
      'FLIP',
      'FLIP',
    ]);
    const steps = ['QUIZ', 'CARD', 'TYPE', 'LISTEN', 'LISTEN'] as const;
    expect(srsQuestionTypes(words(0, 0, 3, 4), [...steps]).types).toEqual([
      'CARD',
      'CARD',
      'CARD',
      'CARD',
    ]);
  });

  it('turns CONTEXT into QUIZ for a word without a context sentence', () => {
    const steps = ['CONTEXT', 'CONTEXT', 'TYPE', 'LISTEN', 'LISTEN'] as const;
    const result = srsQuestionTypes(
      [
        { srsLevel: 0, hasContext: true },
        { srsLevel: 0, hasContext: false },
        { srsLevel: 2, hasContext: false },
        { srsLevel: 3, hasContext: false },
      ],
      [...steps],
    );
    expect(result.types).toEqual(['CONTEXT', 'QUIZ', 'TYPE', 'LISTEN']);
    expect(result.modes).toEqual([
      'MULTIPLE_CHOICE',
      'MULTIPLE_CHOICE',
      'TYPE_ANSWER',
      'DICTATION',
    ]);
  });
});
