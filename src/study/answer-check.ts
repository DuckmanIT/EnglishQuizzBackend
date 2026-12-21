import type { Rating } from '../generated/prisma/enums.js';

/**
 * Normalizes an answer for comparison: Unicode NFC (so "ế" typed as e + combining marks matches),
 * lower case, surrounding punctuation removed, inner whitespace collapsed.
 * Diacritics are kept on purpose: "ban" and "bán" are different words.
 */
export function normalizeAnswer(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(/[.,!?;:"“”'‘’()[\]{}…]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Edit distance, in characters for strings and in items for lists. */
export function levenshtein(
  a: string | string[],
  b: string | string[],
): number {
  const x = [...a];
  const y = [...b];
  let previous = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const current = [i];
    for (let j = 1; j <= y.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[y.length];
}

/** Typos tolerated before a typed answer counts as wrong: none for short words, up to 2 for long ones. */
export function typoTolerance(expected: string): number {
  const length = [...expected].length;
  if (length <= 4) return 0;
  if (length <= 8) return 1;
  return 2;
}

export interface GradedAnswer {
  correct: boolean;
  rating: Rating;
  /** Edit distance to the expected answer (typed modes only). */
  distance?: number;
}

/** Dictation / type-answer: exact → GOOD, small typo → HARD (still counted correct), else AGAIN. */
export function gradeTyped(answer: string, expected: string): GradedAnswer {
  const a = normalizeAnswer(answer);
  const e = normalizeAnswer(expected);
  const distance = levenshtein(a, e);
  if (distance === 0) return { correct: true, rating: 'GOOD', distance };
  if (a.length > 0 && distance <= typoTolerance(e)) {
    return { correct: true, rating: 'HARD', distance };
  }
  return { correct: false, rating: 'AGAIN', distance };
}

/** The answer must match exactly, apart from case, punctuation and spacing. */
export function gradeExact(answer: string, expected: string): GradedAnswer {
  const distance = levenshtein(
    normalizeAnswer(answer),
    normalizeAnswer(expected),
  );
  return distance === 0
    ? { correct: true, rating: 'GOOD', distance }
    : { correct: false, rating: 'AGAIN', distance };
}

/** The best result over what the speech recognizer may have heard. */
export function gradeSpoken(heard: string[], expected: string): GradedAnswer {
  return heard
    .map((text) => gradeTyped(text, expected))
    .reduce((best, next) =>
      (next.distance ?? 0) < (best.distance ?? 0) ? next : best,
    );
}

/** Lower-case words; apostrophes are dropped ("it's" = "its"), other punctuation separates words. */
function sentenceWords(text: string): string[] {
  return (
    text
      .normalize('NFC')
      .toLowerCase()
      .replace(/['’‘`´]/g, '')
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  );
}

/** Words that may be wrong, missing or extra: none in very short sentences, 2 in long ones. */
export function wordTolerance(wordCount: number): number {
  if (wordCount < 5) return 0;
  return wordCount < 12 ? 1 : 2;
}

/** A translated sentence, compared word by word with the model sentence; `distance` is in words. */
export function gradeSentence(answer: string, expected: string): GradedAnswer {
  const words = sentenceWords(expected);
  const distance = levenshtein(sentenceWords(answer), words);
  if (distance === 0) return { correct: true, rating: 'GOOD', distance };
  return distance <= wordTolerance(words.length)
    ? { correct: true, rating: 'HARD', distance }
    : { correct: false, rating: 'AGAIN', distance };
}

/** Answers this fast in multiple-choice/match are rated EASY instead of GOOD. */
export const FAST_ANSWER_MS = 3000;

/** Multiple choice / match: the chosen option must equal the expected text. */
export function gradeChoice(
  answer: string,
  expected: string,
  durationMs?: number,
): GradedAnswer {
  if (normalizeAnswer(answer) !== normalizeAnswer(expected)) {
    return { correct: false, rating: 'AGAIN' };
  }
  const fast = durationMs !== undefined && durationMs < FAST_ANSWER_MS;
  return { correct: true, rating: fast ? 'EASY' : 'GOOD' };
}

const DASHES = /[‐‑‒–—―−]/g;
const QUOTES = /[‘’‚‛′`´]/g;
const DOUBLE_QUOTES = /[“”„‟″]/g;
const NOT_WORD = /[^\p{L}\p{M}\p{N}\s]/gu;
const EDGE_PUNCTUATION = /^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu;

/** Lower case, one kind of dash and quote, single spaces, no punctuation at either end. */
function normalizeLoose(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(DASHES, '-')
    .replace(QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(EDGE_PUNCTUATION, '')
    .trim();
}

const withoutPunctuation = (value: string) =>
  value.replace(/'/g, '').replace(NOT_WORD, ' ').replace(/\s+/g, ' ').trim();

const withoutParentheses = (value: string) =>
  value
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Vietnamese without tone marks and with đ → d, so "cam xu ly" matches "cầm, xử lý". */
export function stripDiacritics(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFC');
}

/** A part-of-speech label at the end of an answer, like "(n)", "(v, adj)" or "(adv.)". */
const POS_TAG = /\s*\(\s*[a-z]{1,5}\.?(?:\s*[,/]\s*[a-z]{1,5}\.?)*\s*\)\s*$/i;

export function stripPosTag(term: string): string {
  const stripped = term.replace(POS_TAG, '');
  return stripped.trim() ? stripped : term;
}

/**
 * A typed English word: any case and spacing, a part-of-speech label on the expected answer ignored;
 * punctuation is ignored only when the expected answer has some. No near matches.
 */
export function gradeEnglish(answer: string, expected: string): GradedAnswer {
  const e = normalizeLoose(stripPosTag(expected));
  const a = normalizeLoose(answer);
  const hasPunctuation = withoutPunctuation(e) !== e;
  const correct =
    a.length > 0 &&
    (a === e ||
      (hasPunctuation && withoutPunctuation(a) === withoutPunctuation(e)));
  return {
    correct,
    rating: correct ? 'GOOD' : 'AGAIN',
    distance: correct ? 0 : levenshtein(a, e),
  };
}

/** The meanings of a definition, split at "," ";" and "/". */
export function meaningsOf(definition: string): string[] {
  return definition
    .split(/[,;/\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** The first meaning of a definition without what is in parentheses, for the EN → VI hints. */
export function firstMeaning(definition: string): string {
  const first =
    definition
      .split(/[,;\n]/)
      .map((part) => withoutParentheses(part))
      .find(Boolean) ?? definition.trim();
  return first;
}

/**
 * A typed Vietnamese meaning. Right when it matches, apart from case, spacing and the punctuation at
 * either end: the whole definition, the definition without parentheses or without punctuation, any one
 * meaning (split at , ; /, also without parentheses), or any of those without tone marks.
 */
export function gradeVietnamese(
  answer: string,
  definition: string,
): GradedAnswer {
  const a = normalizeLoose(answer);
  const whole = normalizeLoose(definition);
  const candidates = vietnameseAnswers(definition);
  const plain = stripDiacritics(a);
  const correct =
    a.length > 0 &&
    candidates.some(
      (candidate) => candidate === a || stripDiacritics(candidate) === plain,
    );
  return {
    correct,
    rating: correct ? 'GOOD' : 'AGAIN',
    distance: correct ? 0 : levenshtein(a, whole),
  };
}

/** The Vietnamese answers gradeVietnamese accepts for a definition, before tone marks are dropped. */
export function vietnameseAnswers(definition: string): string[] {
  const whole = normalizeLoose(definition);
  const candidates = new Set<string>([
    whole,
    normalizeLoose(withoutParentheses(definition)),
    withoutPunctuation(whole),
  ]);
  for (const meaning of meaningsOf(definition)) {
    candidates.add(normalizeLoose(meaning));
    candidates.add(normalizeLoose(withoutParentheses(meaning)));
  }
  candidates.delete('');
  return [...candidates];
}

/** NFKC, lower case, no punctuation, single spaces; English also loses its accents. */
function normalizeSentence(value: string, lang: 'en' | 'vi'): string {
  let text = value.normalize('NFKC').toLowerCase();
  if (lang === 'en') text = text.normalize('NFD').replace(/\p{M}/gu, '');
  return text
    .replace(/['’‘`´]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFC');
}

/** A translated sentence: must match exactly after normalizing; Vietnamese keeps its tone marks. */
export function gradeSentenceExact(
  answer: string,
  expected: string,
  lang: 'en' | 'vi',
): GradedAnswer {
  const a = normalizeSentence(answer, lang);
  const e = normalizeSentence(expected, lang);
  const correct = a.length > 0 && a === e;
  return {
    correct,
    rating: correct ? 'GOOD' : 'AGAIN',
    distance: levenshtein(sentenceWords(a), sentenceWords(e)),
  };
}

/**
 * The example sentence with each occurrence of the word replaced by as many "_" as it has characters.
 * Case is ignored, but only the word itself is hidden: "handles" stays when the word is "handle".
 */
export function maskExample(example: string, term: string): string {
  const word = stripPosTag(term).trim();
  if (!word) return example;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`,
    'giu',
  );
  return example.replace(pattern, (match) => '_'.repeat([...match].length));
}
