import { cleanWords } from './word-drafts.js';

const draft = (term: unknown, extra: Record<string, unknown> = {}) => ({
  term,
  definition: 'nghĩa',
  phonetic: '/x/',
  partOfSpeech: 'noun',
  example: 'An example.',
  exampleTrans: 'Một ví dụ.',
  sourceWord: null,
  ...extra,
});
const terms = (raw: unknown, input: object = {}) =>
  cleanWords(raw, { text: 't', ...input }).words.map(({ term }) => term);

describe('cleanWords', () => {
  it('drops words that could not be saved, and repeated ones', () => {
    expect(
      terms([
        draft(' river '),
        draft('River'),
        draft(''),
        draft(5),
        draft('x'.repeat(201)),
        draft('no meaning', { definition: ' ' }),
        'not an object',
        null,
        draft('lake'),
      ]),
    ).toEqual(['river', 'lake']);
  });

  it('blanks bad optional fields instead of dropping the word', () => {
    const { words } = cleanWords(
      [
        draft('river', {
          phonetic: '',
          partOfSpeech: 'thing',
          example: 'x'.repeat(501),
          extra: 'ignored',
        }),
      ],
      { text: 't' },
    );
    expect(words).toEqual([
      {
        term: 'river',
        definition: 'nghĩa',
        phonetic: null,
        partOfSpeech: null,
        example: null,
        exampleTrans: null, // no translation without its sentence
        context: null,
        sourceWord: null,
      },
    ]);
  });

  it('keeps a context sentence only when it holds the term', () => {
    const { words } = cleanWords(
      [
        draft('handle', { context: 'Khi Handle nó, bạn phải nhẹ tay.' }),
        draft('river', { context: 'Câu này không có từ cần học.' }),
        draft('lake', { context: 'x lake '.repeat(80) }),
      ],
      { text: 't' },
    );
    expect(words.map(({ context }) => context)).toEqual([
      'Khi Handle nó, bạn phải nhẹ tay.',
      null,
      null, // too long
    ]);
  });

  it('returns at most count words, and never more than 50', () => {
    const many = Array.from({ length: 60 }, (_, i) => draft(`w${i}`));
    expect(terms(many, { count: 7 })).toHaveLength(7);
    expect(terms(many)).toHaveLength(50);
  });

  it('ignores a source word nobody selected', () => {
    const [word] = cleanWords([draft('a', { sourceWord: 'a' })], {
      text: 't',
    }).words;
    expect(word.sourceWord).toBeNull();
  });

  it('keeps only selected words and reports the missing ones', () => {
    const result = cleanWords(
      [
        draft('mitigate', { sourceWord: 'MITIGATING' }),
        draft('mitigate', { sourceWord: 'mitigate' }),
        draft('carbon footprint', { sourceWord: null }),
        draft('intruder', { sourceWord: 'intruder' }),
        draft('second try', { sourceWord: 'mitigating' }),
      ],
      {
        text: 't',
        count: 1, // ignored
        selectedWords: [
          'Mitigating',
          'mitigate',
          'Carbon  footprint',
          'zzz',
          'ZZZ ',
        ],
      },
    );
    expect(result.words.map((w) => [w.term, w.sourceWord])).toEqual([
      ['mitigate', 'Mitigating'],
      ['carbon footprint', 'Carbon  footprint'],
    ]);
    expect(result.missingWords).toEqual(['ZZZ']);
  });

  it.each([undefined, null, 'text', { words: [] }])(
    'throws when the output is %j',
    (raw) => {
      expect(() => cleanWords(raw, { text: 't' })).toThrow();
    },
  );
});
