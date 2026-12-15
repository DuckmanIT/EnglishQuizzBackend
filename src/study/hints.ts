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

/** Hints allowed for an answer: 3, or half the letters for short ones. */
export function maxLetterHints(answer: string): number {
  const letters = characters(answer).filter(isLetter).length;
  return Math.min(MAX_HINTS, Math.floor(letters / 2));
}
