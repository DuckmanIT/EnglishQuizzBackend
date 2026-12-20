import {
  letterHint,
  lettersOf,
  maxLetterHints,
  maxWordHints,
  wordHint,
  letterPositions,
  maskedHint,
  revealedAfter,
  revealMore,
  sentenceWordCount,
  starPattern,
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

describe('random letter hints', () => {
  it('reveals 1, then 2, then half the letters rounded up', () => {
    expect([1, 2, 3].map((used) => revealedAfter(used, 9))).toEqual([1, 2, 5]);
    expect([1, 2, 3].map((used) => revealedAfter(used, 3))).toEqual([1, 2, 2]);
    expect([1, 2, 3].map((used) => revealedAfter(used, 1))).toEqual([1, 1, 1]);
  });

  it('keeps what was shown and adds new letters, never punctuation', () => {
    const answer = "o'clock tea";
    const one = revealMore(answer, [], 1, () => 0);
    expect(one).toEqual([0]);
    const two = revealMore(answer, one, 2, () => 0.99);
    expect(two).toHaveLength(2);
    expect(two).toContain(0);
    const three = revealMore(answer, two, 3);
    expect(three).toHaveLength(5);
    expect(three).toEqual(expect.arrayContaining(two));
    expect(three).not.toContain(1); // the apostrophe
    expect(three).not.toContain(7); // the space
    expect(maskedHint(answer, [0, 2])).toBe("o'c____ ___");
  });

  it('shows sentences as stars, revealing whole words', () => {
    expect(starPattern('I have 2 cats.')).toBe('* **** * ****.');
    expect(starPattern('I have 2 cats.', 2)).toBe('I have * ****.');
    expect(sentenceWordCount(' I have 2 cats. ')).toBe(4);
    expect(letterPositions('a b')).toEqual([0, 2]);
  });
});
