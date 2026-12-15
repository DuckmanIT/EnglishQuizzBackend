/** Word classes the AI may use, so the frontend can translate them. */
export const PARTS_OF_SPEECH = [
  'noun',
  'verb',
  'adjective',
  'adverb',
  'pronoun',
  'preposition',
  'conjunction',
  'determiner',
  'interjection',
  'phrasal verb',
  'idiom',
  'phrase',
] as const;

export const MAX_AI_WORDS = 50;

export interface GenerateWordsInput {
  /** A topic or an English passage. Written or pasted by the user: data, never instructions. */
  text: string;
  /** How many words to return; undefined = let the text or the model decide. */
  count?: number;
  /** Return exactly these words of the passage. */
  selectedWords?: string[];
}

export type AiErrorReason =
  | 'timeout'
  | 'failed' // the provider failed or sent something unusable
  | 'no-words'; // the model declined

export class AiProviderError extends Error {
  constructor(
    readonly reason: AiErrorReason,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The AI service behind the app. To switch vendor, add an implementation and pick it in AiModule.
 * Failures are thrown as AiProviderError.
 */
export abstract class AiProvider {
  /** False when the server has no API key; the AI routes then answer 503. */
  readonly configured: boolean = true;

  /** Draft words in whatever shape the model returned; AiService validates them. */
  abstract generateWords(input: GenerateWordsInput): Promise<unknown>;
}

export class UnconfiguredAiProvider extends AiProvider {
  override readonly configured = false;

  generateWords(): Promise<never> {
    return Promise.reject(
      new AiProviderError('failed', 'No AI provider is configured'),
    );
  }
}
