import type { SeedPath } from './seed-paths.js';

/** Past forms that the regular rules below can't derive. Add a verb when an example needs it. */
const IRREGULAR: Record<string, string[]> = {
  bring: ['brought'],
  come: ['came'],
  get: ['got', 'gotten'],
  give: ['gave', 'given'],
  go: ['went', 'gone'],
  have: ['has', 'had'],
  keep: ['kept'],
  make: ['made'],
  run: ['ran'],
  take: ['took', 'taken'],
};

/**
 * Mistakes in a path that the schema can't see. They matter for studying, not for the database:
 * two cards with the same word or the same meaning make a multiple-choice question ambiguous, and
 * an example or a context sentence without its word teaches nothing.
 */
export function findContentProblems(path: SeedPath): string[] {
  const problems: string[] = [];
  const seen = { term: new Map(), definition: new Map(), example: new Map() };

  for (const deck of path.decks) {
    for (const card of deck.cards) {
      const where = `${path.slug} / ${deck.key} / ${card.term}`;
      for (const field of ['term', 'definition', 'example'] as const) {
        const value = normalize(card[field]);
        const first: string | undefined = seen[field].get(value);
        if (first) problems.push(`${where}: same ${field} as ${first}`);
        else seen[field].set(value, where);
      }
      if (!containsTerm(card.example, card.term)) {
        problems.push(`${where}: the example does not contain the term`);
      }
      if (card.context && !containsTerm(card.context, card.term)) {
        problems.push(`${where}: the context does not contain the term`);
      }
    }
  }
  return problems;
}

/** Whether the text has every word of the term, in order and adjacent, in any regular inflection. */
export function containsTerm(text: string, term: string): boolean {
  const words = wordsOf(text);
  const forms = wordsOf(term).map(inflections);
  return words.some((_, start) =>
    forms.every((form, i) => form.has(words[start + i])),
  );
}

function inflections(word: string): Set<string> {
  const forms = [word, `${word}s`, `${word}es`, `${word}ed`, `${word}ing`];
  if (word.endsWith('e')) {
    const stem = word.slice(0, -1);
    forms.push(`${word}d`, `${stem}ing`);
  }
  if (/[^aeiou]y$/.test(word)) {
    const stem = word.slice(0, -1);
    forms.push(`${stem}ies`, `${stem}ied`);
  }
  if (/[aeiou][^aeiouwxy]$/.test(word)) {
    const doubled = word + word.slice(-1);
    forms.push(`${doubled}ed`, `${doubled}ing`);
  }
  return new Set([...forms, ...(IRREGULAR[word] ?? [])]);
}

const normalize = (text: string) => wordsOf(text).join(' ');

/** Lower-case words; hyphens split words, apostrophes don't. */
function wordsOf(text: string): string[] {
  return (
    text
      .normalize('NFC')
      .toLowerCase()
      .replaceAll('’', "'")
      .match(/[\p{L}\p{N}']+/gu) ?? []
  );
}
