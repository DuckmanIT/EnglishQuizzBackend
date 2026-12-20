import { readFileSync } from 'node:fs';
import { containsTerm, findContentProblems } from './content-check.js';
import {
  parseSeedPath,
  readSeedPaths,
  seedId,
  type SeedPath,
} from './seed-paths.js';

// The file as first seeded into production. Never edit it.
const ieltsBasicV1: unknown = JSON.parse(
  readFileSync('test/fixtures/ielts-basic-v1.json', 'utf8'),
);

const card = (term: string, extra: Record<string, unknown> = {}) => ({
  term,
  partOfSpeech: 'noun',
  phonetic: '/x/',
  definition: `nghĩa của ${term}`,
  example: `This is a ${term}.`,
  exampleTrans: `Đây là ${term}.`,
  ...extra,
});

const pathWith = (...decks: Record<string, unknown>[][]) =>
  parseSeedPath(
    {
      slug: 'demo',
      group: 'ielts',
      title: 'Demo',
      description: null,
      language: 'en',
      level: null,
      difficulty: 1,
      position: 1,
      decks: decks.map((cards, i) => ({
        key: `deck-${i + 1}`,
        title: `Deck ${i + 1}`,
        description: null,
        cards,
      })),
    },
    'demo.json',
  );

describe('findContentProblems', () => {
  it('accepts a clean path', () => {
    expect(
      findContentProblems(pathWith([card('cat'), card('dog')], [card('cow')])),
    ).toEqual([]);
  });

  it.each([
    ['term', card('Cat', { definition: 'khác', example: 'One more cat.' })],
    ['definition', card('dog', { definition: 'Nghĩa của cat' })],
    ['example', card('a cat', { example: 'This is a cat!' })],
  ])('reports a repeated %s, even in another deck', (field, second) => {
    expect(findContentProblems(pathWith([card('cat')], [second]))).toEqual([
      `demo / deck-2 / ${second.term}: same ${field} as demo / deck-1 / cat`,
    ]);
  });

  it('reports an example without its term', () => {
    const path = pathWith([card('cat', { example: 'A dog in a category.' })]);
    expect(findContentProblems(path)).toEqual([
      'demo / deck-1 / cat: the example does not contain the term',
    ]);
  });
});

describe('containsTerm', () => {
  it.each([
    ['She works to pay her tuition fees.', 'tuition fee'],
    ['They studied hard.', 'study'],
    ['He dropped out last year.', 'drop out'],
    ['We are recycling paper.', 'recycle'],
    ['It took off.', 'take off'],
    ['A user-friendly phone.', 'user-friendly'],
    ['It’s up to you.', "it's up to you"],
  ])('finds the term in %j', (text, term) => {
    expect(containsTerm(text, term)).toBe(true);
  });

  it.each([
    ['The fee for tuition is high.', 'tuition fee'],
    ['An accessible site.', 'access'],
    ['Set it.', 'set off'],
  ])('does not find it in %j', (text, term) => {
    expect(containsTerm(text, term)).toBe(false);
  });
});

it.each(['partOfSpeech', 'phonetic', 'definition', 'example', 'exampleTrans'])(
  'rejects a card without %s',
  (field) => {
    expect(() => pathWith([card('cat', { [field]: undefined })])).toThrow(
      new RegExp(`Invalid demo\\.json[^]*${field}`),
    );
    expect(() => pathWith([card('cat', { [field]: ' ' })])).toThrow(/Invalid/);
  },
);

describe('context sentence', () => {
  it('is optional, and must hold the term when given', () => {
    const path = pathWith([
      card('handle', { context: 'Khi handle nó, bạn phải nhẹ tay.' }),
      card('cat', { context: 'Câu này thiếu từ.' }),
      card('dog'),
    ]);
    expect(path.decks[0].cards[2].context).toBeUndefined();
    expect(findContentProblems(path)).toEqual([
      'demo / deck-1 / cat: the context does not contain the term',
    ]);
    expect(() =>
      pathWith([card('cat', { context: 'cat '.repeat(200) })]),
    ).toThrow(/Invalid/);
  });
});

describe('the real files', () => {
  const paths = readSeedPaths();

  it.each(paths.map((path) => [path.slug, path] as const))(
    '%s has no content problem',
    (_, path) => {
      expect(findContentProblems(path)).toEqual([]);
    },
  );

  // [slug, decks, smallest deck, largest deck]
  it.each([
    ['ielts-co-ban-theo-chu-de', 10, 20, 25],
    ['ielts-nang-cao-theo-chu-de', 8, 20, 20],
    ['cum-tu-writing-task-2', 6, 15, 15],
    ['speaking-hang-ngay', 6, 15, 15],
  ])('%s has %i decks of %i to %i cards', (slug, decks, min, max) => {
    const path = paths.find((p) => p.slug === slug);
    const sizes = path?.decks.map(({ cards }) => cards.length) ?? [];
    expect(sizes).toHaveLength(decks);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(min);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(max);
  });

  it('never teaches the same term in two IELTS paths', () => {
    const terms = paths
      .filter(({ group }) => group.startsWith('ielts'))
      .flatMap(({ decks }) => decks.flatMap(({ cards }) => cards))
      .map(({ term }) => term.toLowerCase());
    expect(terms.filter((term, at) => terms.indexOf(term) !== at)).toEqual([]);
  });

  it('keeps the ids of the 30 cards already in production', () => {
    // A card's id derives from the slug, the deck key and the term (or its `key`): renaming any of
    // them would leave the users' progress on an orphan card.
    const idsOf = (path?: SeedPath) =>
      path?.decks.flatMap((deck) =>
        deck.cards.map((c) =>
          seedId(path.slug, deck.key, (c.key ?? c.term).toLowerCase()),
        ),
      );
    const v1 = parseSeedPath(ieltsBasicV1, 'ielts-basic-v1.json');
    expect(idsOf(v1)).toHaveLength(30);
    expect(idsOf(paths.find(({ slug }) => slug === v1.slug))).toEqual(
      expect.arrayContaining(idsOf(v1) ?? []),
    );
  });
});
