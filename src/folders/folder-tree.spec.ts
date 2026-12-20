import type { Visibility } from '../generated/prisma/enums.js';
import { byTitle, FolderForest, type TreeFolder } from './folder-tree.js';

const OWNER = 'owner';
const OTHER = 'other';

const f = (
  id: string,
  parentId: string | null,
  visibility: Visibility = 'PRIVATE',
): TreeFolder => ({ id, parentId, ownerId: OWNER, visibility });

// a ─ b ─ c ─ d      e (top level)
//     └ p (public) ─ q (private)
const forest = new FolderForest(
  [
    f('a', null, 'PUBLIC'),
    f('b', 'a', 'PUBLIC'),
    f('c', 'b'),
    f('d', 'c', 'PUBLIC'),
    f('e', null),
    f('p', 'b', 'PUBLIC'),
    f('q', 'p'),
  ],
  [
    { folderId: 'a', visibility: 'PUBLIC', cardCount: 10 },
    { folderId: 'a', visibility: 'PRIVATE', cardCount: 1 },
    { folderId: 'b', visibility: 'PUBLIC', cardCount: 5 },
    { folderId: 'c', visibility: 'PUBLIC', cardCount: 7 },
    { folderId: 'd', visibility: 'PUBLIC', cardCount: 3 },
    { folderId: 'p', visibility: 'UNLISTED', cardCount: 2 },
    { folderId: 'q', visibility: 'PUBLIC', cardCount: 4 },
    { folderId: null, visibility: 'PUBLIC', cardCount: 100 },
  ],
);

describe('FolderForest', () => {
  it('knows depths and ancestors', () => {
    expect(forest.depth('a')).toBe(1);
    expect(forest.depth('d')).toBe(4);
    expect(forest.ancestors('d').map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(forest.ancestors('a')).toEqual([]);
  });

  it('finds descendants and the height of a subtree', () => {
    expect([...forest.descendantIds('b')].sort()).toEqual(['c', 'd', 'p', 'q']);
    expect(forest.descendantIds('e').size).toBe(0);
    expect(forest.height('a')).toBe(4);
    expect(forest.height('b')).toBe(3);
    expect(forest.height('d')).toBe(1);
  });

  it('totals the whole subtree for the owner', () => {
    expect(forest.stats('a', OWNER)).toEqual({
      depth: 1,
      childCount: 1,
      directDeckCount: 2,
      deckCount: 7,
      cardCount: 32,
    });
    expect(forest.stats('b', OWNER)).toMatchObject({
      childCount: 2,
      deckCount: 5,
      cardCount: 21,
    });
  });

  it('only goes through non-private folders and decks for others', () => {
    // a(10) + b(5) + p(2); c and q are private, so d inside c is not reached either.
    expect(forest.stats('a', OTHER)).toEqual({
      depth: 1,
      childCount: 1,
      directDeckCount: 1,
      deckCount: 3,
      cardCount: 17,
    });
    expect(forest.visibleChildren('b', OTHER).map(({ id }) => id)).toEqual([
      'p',
    ]);
    expect(forest.visibleSubtree('a', OTHER).map(({ id }) => id)).toEqual([
      'a',
      'b',
      'p',
    ]);
    expect(forest.visibleSubtree('a', OWNER)).toHaveLength(6);
  });

  it('does not loop on a cycle in the data', () => {
    const broken = new FolderForest(
      [
        { id: 'x', parentId: 'y', ownerId: OWNER, visibility: 'PRIVATE' },
        { id: 'y', parentId: 'x', ownerId: OWNER, visibility: 'PRIVATE' },
      ],
      [],
    );
    expect(broken.depth('x')).toBe(2);
    expect([...broken.descendantIds('x')]).toEqual(['y']);
    expect(broken.height('x')).toBe(2);
    expect(broken.visibleSubtree('x', OWNER)).toHaveLength(2);
  });

  it('treats a parent outside the forest as the top level', () => {
    const orphan = new FolderForest([f('x', 'gone')], []);
    expect(orphan.depth('x')).toBe(1);
  });
});

describe('byTitle', () => {
  it('sorts by title ignoring case, then by id', () => {
    const rows = [
      { id: '2', title: 'beta' },
      { id: '1', title: 'Beta' },
      { id: '3', title: 'Alpha' },
    ];
    expect(rows.sort(byTitle).map(({ id }) => id)).toEqual(['3', '1', '2']);
  });
});
