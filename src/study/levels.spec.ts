import { atLevel, levelOf } from './levels.js';

describe('levelOf (old SRS page levels 1–6)', () => {
  it.each([
    [0, 1],
    [1, 2],
    [4, 5],
    [5, 6],
  ])('SRS level %i is page level %i', (srsLevel, level) => {
    expect(levelOf(srsLevel)).toBe(level);
    expect(atLevel(levelOf(srsLevel))).toEqual({ srsLevel });
  });
});
