import { levelOf } from './levels.js';

describe('levelOf', () => {
  it.each([
    ['LEARNING', 0, 1],
    ['RELEARNING', 90, 1],
    ['REVIEW', 0, 2],
    ['REVIEW', 3, 2],
    ['REVIEW', 4, 3],
    ['REVIEW', 9, 3],
    ['REVIEW', 10, 4],
    ['REVIEW', 20, 4],
    ['REVIEW', 21, 5],
    ['REVIEW', 59, 5],
    ['REVIEW', 60, 6],
    ['REVIEW', 4000, 6],
  ] as const)('%s with %i days is level %i', (state, days, level) => {
    expect(levelOf(state, days)).toBe(level);
  });
});
