import { rank } from './ranking.js';

describe('rank', () => {
  it('gives equal values the same rank and skips the next ones', () => {
    const ranks = rank([9, 5, 5, 2, 0, 0].map((value) => ({ value })));
    expect(ranks.map((r) => r.rank)).toEqual([1, 2, 2, 4, 5, 5]);
  });

  it('handles an empty list', () => {
    expect(rank([])).toEqual([]);
  });
});
