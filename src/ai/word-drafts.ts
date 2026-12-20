import { z } from 'zod';
import { FIELD_MAX_LENGTH as MAX } from '../cards/card-import.js';
import {
  MAX_AI_WORDS,
  PARTS_OF_SPEECH,
  type GenerateWordsInput,
} from './ai-provider.js';

const required = (max: number) => z.string().trim().min(1).max(max);
// A bad optional field costs that field, not the whole word.
const optional = (max: number) => required(max).nullable().catch(null);

const draftSchema = z.object({
  term: required(MAX.term),
  definition: required(MAX.definition),
  phonetic: optional(MAX.phonetic),
  partOfSpeech: z.enum(PARTS_OF_SPEECH).nullable().catch(null),
  context: optional(MAX.context),
  example: optional(MAX.example),
  exampleTrans: optional(MAX.exampleTrans),
  sourceWord: z.string().nullable().catch(null),
});

export type WordDraft = z.infer<typeof draftSchema>;

export interface CleanWords {
  words: WordDraft[];
  /** Selected words the model returned nothing usable for. */
  missingWords: string[];
}

/**
 * Turns raw model output into words that can be saved as cards: drops unusable and repeated ones and,
 * when the user selected words, anything they did not select. Throws if the output is not a list.
 */
export function cleanWords(
  raw: unknown,
  { count, selectedWords }: GenerateWordsInput,
): CleanWords {
  const selected = new Map(
    selectedWords?.map((word) => [toKey(word), word.trim()]),
  );
  const answered = new Set<string>();
  const terms = new Set<string>();
  const words: WordDraft[] = [];

  for (const item of z.array(z.unknown()).parse(raw)) {
    const draft = draftSchema.safeParse(item).data;
    if (!draft) continue;

    let sourceWord: string | null = null;
    if (selectedWords) {
      const source = toKey(draft.sourceWord ?? draft.term);
      if (!selected.has(source) || answered.has(source)) continue;
      answered.add(source);
      sourceWord = selected.get(source)!;
    }
    // Two selected forms can share a term ("mitigate", "mitigating"): keep one, neither is missing.
    if (terms.has(toKey(draft.term))) continue;
    terms.add(toKey(draft.term));
    words.push({
      ...draft,
      exampleTrans: draft.example ? draft.exampleTrans : null,
      // A context sentence without the English word teaches nothing.
      context:
        draft.context && toKey(draft.context).includes(toKey(draft.term))
          ? draft.context
          : null,
      sourceWord,
    });
  }

  const limit = selectedWords ? MAX_AI_WORDS : (count ?? MAX_AI_WORDS);
  return {
    words: words.slice(0, limit),
    missingWords: [...selected]
      .filter(([key]) => !answered.has(key))
      .map(([, word]) => word),
  };
}

function toKey(word: string): string {
  return word.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}
