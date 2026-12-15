import { letterHint, maxLetterHints } from './hints.js';

describe('letterHint', () => {
  it.each([
    ['carbon footprint', 0, '______ _________'],
    ['carbon footprint', 2, 'ca____ _________'],
    ["it's up-to-date", 3, "it's __-__-____"],
    ['covid19', 1, 'c______'],
    ['học bổng', 3, 'học ____'],
    ['học', 1, 'h__'], // "ọ" typed as o + a combining dot
    ['食べる', 1, '食__'],
    ['ab', 5, 'ab'],
  ])('%s, %i letters', (answer, revealed, hint) => {
    expect(letterHint(answer, revealed)).toBe(hint);
  });
});

describe('maxLetterHints', () => {
  it.each([
    ['a', 0],
    ['go', 1],
    ['apple', 2],
    ['banana', 3],
    ['carbon footprint', 3],
    ['a-b c', 1],
  ])('%s: %i', (answer, max) => {
    expect(maxLetterHints(answer)).toBe(max);
  });
});
