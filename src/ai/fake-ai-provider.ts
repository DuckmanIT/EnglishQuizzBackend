import {
  AiProvider,
  AiProviderError,
  type GenerateWordsInput,
} from './ai-provider.js';

const SAMPLES = [
  ['river', '/ˈrɪvə/', 'noun', 'con sông'],
  ['plant', '/plɑːnt/', 'verb', 'trồng (cây)'],
  ['clean', '/kliːn/', 'adjective', 'sạch'],
  ['quickly', '/ˈkwɪkli/', 'adverb', 'một cách nhanh chóng'],
  ['forest', '/ˈfɒrɪst/', 'noun', 'khu rừng'],
] as const;

/**
 * Offline stand-in for tests and local development (AI_PROVIDER=fake). "#fail" and "#empty" in the
 * text simulate a provider failure and an answer without words.
 */
export class FakeAiProvider extends AiProvider {
  generateWords({
    text,
    count,
    selectedWords,
  }: GenerateWordsInput): Promise<unknown> {
    if (text.includes('#fail')) {
      return Promise.reject(new AiProviderError('failed', 'Simulated failure'));
    }
    if (text.includes('#empty')) return Promise.resolve([]);
    if (selectedWords) {
      return Promise.resolve(
        selectedWords.map((word) => draft(word, null, null, word)),
      );
    }
    return Promise.resolve(
      Array.from({ length: count ?? 10 }, (_, index) => {
        const [term, phonetic, partOfSpeech] = SAMPLES[index % SAMPLES.length];
        const round = Math.floor(index / SAMPLES.length);
        return draft(
          round ? `${term} ${round + 1}` : term,
          phonetic,
          partOfSpeech,
          null,
          SAMPLES[index % SAMPLES.length][3],
        );
      }),
    );
  }
}

function draft(
  term: string,
  phonetic: string | null,
  partOfSpeech: string | null,
  sourceWord: string | null,
  definition = `nghĩa mẫu của "${term}"`,
) {
  return {
    term,
    phonetic,
    partOfSpeech,
    definition,
    context: `Đây là câu ngữ cảnh có từ ${term} ở giữa.`,
    example: `This is a sample sentence with "${term}".`,
    exampleTrans: `Đây là câu mẫu có từ "${term}".`,
    sourceWord,
  };
}
