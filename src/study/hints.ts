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

/** Hints for a typed word or sentence: always 3 when there is anything to reveal. */
export const TYPED_HINTS = MAX_HINTS;

/** Indexes (in characters as a reader sees them) of the letters and digits of a text. */
export function letterPositions(text: string): number[] {
  return characters(text).flatMap((char, i) => (isLetter(char) ? [i] : []));
}

/** Letters shown after `used` hints: 1, then 2, then half of them rounded up (never fewer than before). */
export function revealedAfter(used: number, letterCount: number): number {
  const target =
    used <= 0
      ? 0
      : used === 1
        ? 1
        : used === 2
          ? 2
          : Math.max(2, Math.ceil(letterCount / 2));
  return Math.min(target, letterCount);
}

/**
 * The positions to show after one more hint: those already shown plus new ones picked at random among
 * the hidden letters, up to revealedAfter(used).
 */
export function revealMore(
  answer: string,
  shown: number[],
  used: number,
  random: () => number = Math.random,
): number[] {
  const letters = letterPositions(answer);
  const kept = shown.filter((i) => letters.includes(i));
  const hidden = letters.filter((i) => !kept.includes(i));
  const wanted = revealedAfter(used, letters.length) - kept.length;
  const picked: number[] = [];
  for (let n = 0; n < wanted && hidden.length > 0; n++) {
    const [index] = hidden.splice(Math.floor(random() * hidden.length), 1);
    picked.push(index);
  }
  return [...kept, ...picked].sort((a, b) => a - b);
}

/** The answer with the letters at `positions` shown and the other letters as "_"; the rest stays. */
export function maskedHint(answer: string, positions: number[]): string {
  const shown = new Set(positions);
  return characters(answer)
    .map((char, i) => (isLetter(char) && !shown.has(i) ? '_' : char))
    .join('');
}

/**
 * A sentence with each letter and digit as "*", spaces and punctuation kept, and its first
 * `revealedWords` words shown in full.
 */
export function starPattern(sentence: string, revealedWords = 0): string {
  let word = 0;
  let inWord = false;
  return characters(sentence)
    .map((char) => {
      if (/^\s/u.test(char)) {
        if (inWord) word++;
        inWord = false;
        return char;
      }
      inWord = true;
      return isLetter(char) && word >= revealedWords ? '*' : char;
    })
    .join('');
}

/** Words of a sentence, as starPattern counts them. */
export function sentenceWordCount(sentence: string): number {
  return sentence.trim() ? sentence.trim().split(/\s+/).length : 0;
}
