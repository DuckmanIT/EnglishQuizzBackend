import {
  letterHint,
  lettersOf,
  maxLetterHints,
  maxWordHints,
  wordHint,
} from './hints.js';

describe('word hints', () => {
  it('reveals words from the start, at most 3 and half the sentence', () => {
    const sentence = 'The river is very  deep here.';
    expect(maxWordHints(sentence)).toBe(3);
    expect(wordHint(sentence, 1)).toBe('The …');
    expect(wordHint(sentence, 3)).toBe('The river is …');
    expect(maxWordHints('I like tea.')).toBe(1);
    expect(maxWordHints('Hello!')).toBe(0);
  });
});

describe('lettersOf', () => {
  it('drops spaces and punctuation', () => {
    expect(lettersOf("It's Up-to-DATE").join('')).toBe('itsuptodate');
    expect(lettersOf('Đường')).toEqual(['đ', 'ư', 'ờ', 'n', 'g']);
  });
});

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
