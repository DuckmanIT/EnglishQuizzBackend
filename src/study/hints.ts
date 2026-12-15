const MAX_HINTS = 3;

/** Splits into characters as a reader sees them, so "é" typed as two code points counts as one. */
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const isLetter = (char: string) => /^[\p{L}\p{N}]/u.test(char);

function characters(text: string): string[] {
  return Array.from(
    segmenter.segment(text.normalize('NFC')),
    ({ segment }) => segment,
  );
}

/** The answer with its first `revealed` letters shown and the others as "_"; the rest stays. */
export function letterHint(answer: string, revealed = 0): string {
  let seen = 0;
  return characters(answer)
    .map((char) => (isLetter(char) && ++seen > revealed ? '_' : char))
    .join('');
}

/** The letters of a text in lower case, without spaces and punctuation. */
export function lettersOf(text: string): string[] {
  return characters(text)
    .filter(isLetter)
    .map((char) => char.toLowerCase());
}

/** Hints allowed for an answer: 3, or half the letters for short ones. */
export function maxLetterHints(answer: string): number {
  return maxHints(lettersOf(answer).length);
}

const wordsOf = (sentence: string) => sentence.trim().split(/\s+/);

/** The first `revealed` words of a sentence. */
export function wordHint(sentence: string, revealed: number): string {
  return `${wordsOf(sentence).slice(0, revealed).join(' ')} …`;
}

/** Hints allowed for a sentence: 3, or half the words for short ones. */
export function maxWordHints(sentence: string): number {
  return maxHints(wordsOf(sentence).length);
}

function maxHints(units: number): number {
  return Math.min(MAX_HINTS, Math.floor(units / 2));
}
