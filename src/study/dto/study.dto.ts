import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CardDto } from '../../cards/dto/card.dto.js';
import {
  CardState,
  Rating,
  SessionMode,
  StudyMode,
} from '../../generated/prisma/enums.js';

export class StudyQueueQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Limit to one deck; omitted = all my decks and decks I study',
  })
  @IsOptional()
  @IsUUID()
  deckId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Limit to one learning path (its id, not the slug); cannot be combined with deckId',
  })
  @IsOptional()
  @IsUUID()
  pathId?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}

export const MAX_SESSION_LIMIT = 200;
export const MAX_PRACTICE_DECKS = 10;

export const STUDY_POOLS = ['QUEUE', 'ALL', 'PRACTICE'] as const;
export type StudyPool = (typeof STUDY_POOLS)[number];

export const LEARNED_FILTERS = ['UNLEARNED', 'LEARNED', 'ALL'] as const;
export type LearnedFilter = (typeof LEARNED_FILTERS)[number];

export const PRACTICE_ORDERS = ['RANDOM', 'SEQUENTIAL'] as const;
export type PracticeOrder = (typeof PRACTICE_ORDERS)[number];

export const DIRECTIONS = ['VI_EN', 'EN_VI'] as const;
/** VI_EN: see the meaning, type the English. EN_VI: see the English, type the meaning. */
export type Direction = (typeof DIRECTIONS)[number];

export const SRS_TYPES = ['CARD', 'QUIZ', 'CONTEXT', 'TYPE', 'LISTEN'] as const;
export type SrsType = (typeof SRS_TYPES)[number];

export class CreateSessionDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  deckId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Study a whole learning path (its id, not the slug); cannot be combined with deckId',
  })
  @IsOptional()
  @IsUUID()
  pathId?: string;

  @ApiProperty({
    enum: SessionMode,
    enumName: 'SessionMode',
    description:
      'MIXED picks a mode per question: FLIP / MULTIPLE_CHOICE for new cards, MULTIPLE_CHOICE / TYPE_ANSWER / DICTATION for studied ones',
  })
  @IsEnum(SessionMode)
  mode: SessionMode;

  @ApiPropertyOptional({
    enum: STUDY_POOLS,
    enumName: 'StudyPool',
    description:
      'QUEUE: due words, then new ones within the daily limit. ALL: free practice on every word in scope: due, then studied (random order), then new ones. Default: ALL for RHYTHM_TYPE, QUICK_CHOICE, WORD_BUILD, TRANSLATE and PRONUNCIATION, otherwise QUEUE',
  })
  @IsOptional()
  @IsIn(STUDY_POOLS)
  pool?: StudyPool;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    maxItems: MAX_PRACTICE_DECKS,
    description:
      'pool PRACTICE only: up to 10 readable decks; omitted = my decks and decks I study',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PRACTICE_DECKS)
  @IsUUID('all', { each: true })
  deckIds?: string[];

  @ApiPropertyOptional({
    enum: LEARNED_FILTERS,
    enumName: 'LearnedFilter',
    default: 'UNLEARNED',
    description:
      'pool PRACTICE only: words marked learned, not learned, or all',
  })
  @IsOptional()
  @IsIn(LEARNED_FILTERS)
  learned?: LearnedFilter;

  @ApiPropertyOptional({
    enum: PRACTICE_ORDERS,
    enumName: 'PracticeOrder',
    default: 'RANDOM',
    description:
      'pool PRACTICE only: RANDOM (stable for one seed) or SEQUENTIAL (deck order, then card order)',
  })
  @IsOptional()
  @IsIn(PRACTICE_ORDERS)
  order?: PracticeOrder;

  @ApiPropertyOptional({
    maxLength: 64,
    description:
      'pool PRACTICE, RANDOM only: keep the same seed for the next batches; generated when omitted',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  seed?: string;

  @ApiPropertyOptional({
    maxLength: 200,
    description:
      'pool PRACTICE only: practice.nextCursor of the previous batch',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  after?: string;

  @ApiPropertyOptional({
    enum: DIRECTIONS,
    enumName: 'Direction',
    default: 'VI_EN',
    description:
      'Default direction of TYPE_ANSWER and TRANSLATE questions; each answer still says its own',
  })
  @IsOptional()
  @IsIn(DIRECTIONS)
  direction?: Direction;

  @ApiPropertyOptional({
    description:
      'With replayOf: only the words whose first answer in that session was wrong',
  })
  @IsOptional()
  @IsBoolean()
  wrongOnly?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'One of my older sessions: practise the same words again. Cannot be combined with deckId, pathId, pool or limit',
  })
  @IsOptional()
  @IsUUID()
  replayOf?: string;

  // No initializer: the service has to know whether it was sent.
  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_SESSION_LIMIT,
    default: 20,
    description:
      'Most questions in the session. For every word of a deck, send pool ALL and a limit of at least its card count',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SESSION_LIMIT)
  limit?: number;
}

export class RequestHintDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  sessionId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  cardId: string;

  @ApiPropertyOptional({
    enum: DIRECTIONS,
    enumName: 'Direction',
    default: 'VI_EN',
    description:
      'TYPE_ANSWER / TRANSLATE: EN_VI hints the (first) meaning or the translated sentence',
  })
  @IsOptional()
  @IsIn(DIRECTIONS)
  direction?: Direction;
}

export class HintDto {
  @ApiProperty({
    example: 'ca____ _________',
    description: 'The answer with every letter not revealed yet as "_"',
  })
  hint: string;

  @ApiProperty()
  used: number;

  @ApiProperty()
  remaining: number;
}

export class SubmitAnswerDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  cardId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Session the card came from; needed to complete the session and earn coins',
  })
  @IsOptional()
  @IsUUID()
  sessionId?: string;

  @ApiProperty({
    enum: StudyMode,
    enumName: 'StudyMode',
    description: "The question's mode (never MIXED)",
  })
  @IsEnum(StudyMode)
  mode: StudyMode;

  @ApiPropertyOptional({
    enum: Rating,
    enumName: 'Rating',
    description:
      'FLIP outside an SRS session (self-graded): AGAIN = wrong, the others = right; ignored otherwise',
  })
  @IsOptional()
  @IsEnum(Rating)
  rating?: Rating;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 5,
    description:
      'FLIP in an SRS session: the new level the learner picked; right when > 0 and ≥ the old level',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5)
  srsLevel?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 3,
    description:
      'Hints shown before answering; the server takes the higher of this and the hints it gave',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3)
  hintsUsed?: number;

  @ApiPropertyOptional({
    enum: DIRECTIONS,
    enumName: 'Direction',
    default: 'VI_EN',
    description:
      'TYPE_ANSWER / TRANSLATE: the direction this question was shown in',
  })
  @IsOptional()
  @IsIn(DIRECTIONS)
  direction?: Direction;

  @ApiPropertyOptional({
    maxLength: 1000,
    description:
      'Required for every mode except FLIP: the chosen option (MULTIPLE_CHOICE, MATCH, QUICK_CHOICE), the typed or built text, or what the browser heard (PRONUNCIATION)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  answer?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: 5,
    description:
      'PRONUNCIATION only: other results of the speech recognizer; one match is enough',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  alternatives?: string[];

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Time spent on the question',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3_600_000)
  durationMs?: number;
}

export class QueueItemDto {
  @ApiProperty({ type: CardDto })
  card: CardDto;

  @ApiProperty({ enum: CardState, enumName: 'CardState' })
  state: CardState;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  due: Date | null;

  @ApiProperty({ description: 'Never studied before' })
  isNew: boolean;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'null = not in the SRS yet',
  })
  srsLevel: number | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  nextReviewAt: Date | null;
}

export class StudyQueueDto {
  @ApiProperty({
    type: [QueueItemDto],
    description: 'Due reviews first (oldest due first), then new cards',
  })
  items: QueueItemDto[];

  @ApiProperty({
    description:
      'All cards due now in this scope (may exceed the returned items)',
  })
  dueCount: number;

  @ApiProperty({
    description:
      'New cards still allowed today (dailyNewLimit minus new cards studied today)',
  })
  newRemainingToday: number;
}

export class RatingPreviewDto {
  @ApiProperty({ type: String, format: 'date-time' })
  AGAIN: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  HARD: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  GOOD: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  EASY: Date;
}

export class PromptDto {
  @ApiProperty({ description: 'Text shown to the learner' })
  text: string;

  @ApiPropertyOptional()
  phonetic?: string;

  @ApiPropertyOptional()
  imageUrl?: string;

  @ApiPropertyOptional()
  audioUrl?: string;

  @ApiPropertyOptional({
    description:
      'DICTATION only: text to pronounce with text-to-speech when there is no audioUrl. Do not display it.',
  })
  speakText?: string;

  @ApiPropertyOptional({
    description:
      "The card's context sentence (Vietnamese with the term in English); only when the prompt is the term, " +
      'and in DICTATION, where it holds the answer: blank the term out before showing it',
  })
  context?: string;

  @ApiPropertyOptional({
    description: 'Language of speakText / audio',
    example: 'en',
  })
  lang?: string;
}

export class SessionQuestionDto {
  @ApiProperty({
    enum: StudyMode,
    enumName: 'StudyMode',
    description:
      'How to show this question and the `mode` to send with its answer; differs from the session mode only when that is MIXED',
  })
  mode: StudyMode;

  @ApiProperty({ format: 'uuid' })
  cardId: string;

  @ApiProperty({ format: 'uuid' })
  deckId: string;

  @ApiProperty()
  isNew: boolean;

  @ApiProperty({ type: PromptDto })
  prompt: PromptDto;

  @ApiPropertyOptional({
    type: CardDto,
    description:
      'FLIP: the full card, to show its back. RHYTHM_TYPE: the card, to show the word to type',
  })
  card?: CardDto;

  @ApiPropertyOptional({
    type: RatingPreviewDto,
    description:
      'FLIP only: next due date for each rating button; absent when the answer will not change the schedule',
  })
  previews?: RatingPreviewDto;

  @ApiPropertyOptional({
    type: [String],
    description:
      'MULTIPLE_CHOICE / QUICK_CHOICE only: shuffled options (definitions); send the chosen one as `answer`',
  })
  choices?: string[];

  @ApiPropertyOptional({
    description:
      'TYPE_ANSWER / DICTATION only: number of characters in the expected answer',
  })
  answerLength?: number;

  @ApiPropertyOptional({
    example: '______ _________',
    description:
      'TYPE_ANSWER / DICTATION / WORD_BUILD: the expected answer with every letter as "_". TRANSLATE: the sentence to type with every letter as "*"',
  })
  pattern?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'WORD_BUILD only: the letters of the answer, shuffled, in lower case, without spaces and punctuation',
  })
  letters?: string[];

  @ApiPropertyOptional({
    description: 'TRANSLATE only: the word to use in the sentence',
  })
  keyword?: string;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 3,
    description:
      'TYPE_ANSWER / DICTATION / TRANSLATE only: hints available from POST /study/hints (0 in an SRS review from level 3)',
  })
  maxHints?: number;

  @ApiPropertyOptional({
    type: PromptDto,
    description:
      'TYPE_ANSWER / TRANSLATE only: the prompt for EN_VI (the English word, or the English sentence)',
  })
  promptReverse?: PromptDto;

  @ApiPropertyOptional({
    description:
      'TYPE_ANSWER: the first meaning with every letter as "_" (EN_VI). TRANSLATE: the translated sentence with every letter as "*"',
  })
  patternReverse?: string;

  @ApiPropertyOptional({
    description:
      'TYPE_ANSWER / DICTATION / TRANSLATE only: random salt of this question for prefixHashes',
  })
  prefixSalt?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'TYPE_ANSWER / DICTATION / TRANSLATE only: sorted hashes of every prefix of every accepted answer (the English word, or the English sentence in TRANSLATE), to tell the learner while typing whether they are on the right track. Each is the first 8 hex characters of SHA-256 of "<prefixSalt>:<prefix>", where the prefix is the text without tone marks (đ → d), in lower case, without punctuation, with single spaces and no leading space, 1 to prefixCap characters long',
  })
  prefixHashes?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'TYPE_ANSWER / TRANSLATE only: the same as prefixHashes for EN_VI (the Vietnamese meanings, or the translated sentence)',
  })
  prefixHashesReverse?: string[];

  @ApiPropertyOptional({
    description:
      'With prefixHashes: the longest prefix hashed; a longer text is on track while its first prefixCap characters are',
    example: 40,
  })
  prefixCap?: number;

  @ApiProperty({ type: String, nullable: true })
  partOfSpeech: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The example sentence with the word replaced by "_" of the same length',
  })
  exampleMasked: string | null;

  @ApiProperty({ type: String, nullable: true })
  exampleTrans: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Current SRS level; null = not in the SRS yet',
  })
  srsLevel: number | null;

  @ApiPropertyOptional({
    enum: SRS_TYPES,
    enumName: 'SrsType',
    description: 'SRS sessions only: the question type picked for this word',
  })
  srsType?: SrsType;
}

export class LeftOutDto {
  @ApiProperty({
    description:
      'Words in scope that fit the mode but are not in this session: notDue + dailyNewLimit + sessionLimit',
  })
  total: number;

  @ApiProperty({
    description: 'Studied words not due for review yet (pool QUEUE only)',
  })
  notDue: number;

  @ApiProperty({
    description:
      'New words held back because the daily new-word allowance is used up (pool QUEUE only)',
  })
  dailyNewLimit: number;

  @ApiProperty({ description: 'Words cut by the session limit' })
  sessionLimit: number;
}

export class PracticeBatchDto {
  @ApiProperty({ description: 'Send it again with the next batch' })
  seed: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Send as `after` for the next batch; null = no words left',
  })
  nextCursor: string | null;

  @ApiProperty({
    description: 'Words matching the decks, the filter and the mode',
  })
  total: number;
}

export class StudySessionDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Send as `sessionId` with every answer; null when there are no questions',
  })
  id: string | null;

  @ApiProperty({ enum: SessionMode, enumName: 'SessionMode' })
  mode: SessionMode;

  @ApiProperty({
    description:
      'Free practice (pool ALL or a replay): words not due yet keep their schedule, and coins have a daily limit',
  })
  isPractice: boolean;

  @ApiProperty({ type: [SessionQuestionDto] })
  questions: SessionQuestionDto[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'MATCH only: every definition of the session, shuffled, to pair with the prompts',
  })
  matchChoices?: string[];

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'array', items: { type: 'string' } },
    description:
      'MATCH only: boards of at most 8 pairs. Board i holds the next matchBoards[i].length questions; its definitions, shuffled',
  })
  matchBoards?: string[][];

  @ApiProperty({ description: 'An SRS review: answers move the SRS level' })
  isSrs: boolean;

  @ApiPropertyOptional({
    type: () => PracticeBatchDto,
    description: 'pool PRACTICE only',
  })
  practice?: PracticeBatchDto;

  @ApiProperty({
    type: LeftOutDto,
    nullable: true,
    description:
      'Words of the scope left out of this session, and why; null for a replay. Words in scope = questions.length + leftOut.total',
  })
  leftOut: LeftOutDto | null;
}

export class LearnedFlagDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  cardId: string;

  @ApiProperty()
  @IsBoolean()
  isLearned: boolean;
}

export class CompleteSessionOptionsDto {
  @ApiPropertyOptional({
    default: false,
    description:
      'End the session with the words answered so far (at least one), in any mode',
  })
  @IsOptional()
  @IsBoolean()
  early?: boolean;

  @ApiPropertyOptional({
    type: [LearnedFlagDto],
    maxItems: 500,
    description:
      'The "learned" flag of words of the session, saved with the result; other words are ignored',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => LearnedFlagDto)
  learned?: LearnedFlagDto[];
}

export class CompleteSessionDto {
  @ApiProperty({ format: 'uuid' })
  sessionId: string;

  @ApiProperty({ example: 20 })
  coinsEarned: number;

  @ApiProperty({
    description: 'Fewer coins because the daily coin limit was reached',
  })
  coinsCapped: boolean;

  @ApiProperty({ description: 'Same as coinsCapped' })
  dailyCapReached: boolean;

  @ApiProperty({
    description: 'Coins of the answers before the daily limit (at most 5000)',
  })
  coinsExpected: number;

  @ApiProperty({ example: 135, description: 'My balance now' })
  coinBalance: number;

  @ApiProperty({
    example: 17,
    description: 'Cards whose first answer in the session was correct',
  })
  correctCount: number;

  @ApiProperty({
    example: 20,
    description:
      'Cards of the session that still existed on completion; only the answered ones when it ended early',
  })
  totalCount: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'null outside RHYTHM_TYPE, QUICK_CHOICE and WORD_BUILD',
  })
  score: number | null;

  @ApiProperty({
    description: 'Higher than every earlier score of mine in this mode',
  })
  isBestScore: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  completedAt: Date;
}

export class SessionHistoryQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 20;
}

export class SessionHistoryItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: SessionMode, enumName: 'SessionMode' })
  mode: SessionMode;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'null when the session spanned decks, or the deck is gone or no longer readable',
  })
  deckId: string | null;

  @ApiProperty({ type: String, nullable: true })
  deckTitle: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Set when the session covered a whole learning path',
  })
  pathId: string | null;

  @ApiProperty({ type: String, nullable: true })
  pathTitle: string | null;

  @ApiProperty()
  totalCount: number;

  @ApiProperty()
  correctCount: number;

  @ApiProperty()
  coinsEarned: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'null outside RHYTHM_TYPE, QUICK_CHOICE and WORD_BUILD',
  })
  score: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  completedAt: Date;
}

export class SessionHistoryDto {
  @ApiProperty({ type: [SessionHistoryItemDto] })
  items: SessionHistoryItemDto[];
}

export class AnswerResultDto {
  @ApiProperty({
    format: 'uuid',
    description: 'For PATCH /study/answers/{answerId}',
  })
  answerId: string;

  @ApiProperty()
  correct: boolean;

  @ApiProperty({
    description:
      'Coins expected for this answer, streak bonus included; 0 when wrong, repeated or outside a session',
  })
  coins: number;

  @ApiProperty({ description: 'Correct answers in a row, this one included' })
  streak: number;

  @ApiProperty({
    description: 'Coins expected for the whole session so far (at most 5000)',
  })
  sessionCoins: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'SRS level after this answer',
  })
  srsLevel: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'SRS level before this answer; null = was not in the SRS',
  })
  previousSrsLevel: number | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Next SRS review; null = learned for good (level 5, no cycle)',
  })
  nextReviewAt: Date | null;

  @ApiProperty()
  isDue: boolean;

  @ApiProperty({
    enum: Rating,
    enumName: 'Rating',
    description: 'Deprecated: GOOD when right, AGAIN when wrong',
  })
  rating: Rating;

  @ApiProperty({ description: 'The correct answer, to show after answering' })
  expected: string;

  @ApiPropertyOptional({
    description:
      'Typed and spoken modes: edit distance to the expected answer, in letters (in words for TRANSLATE)',
  })
  distance?: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Points for this answer in a RHYTHM_TYPE, QUICK_CHOICE or WORD_BUILD session, 0 for a repeated card; otherwise null',
  })
  points: number | null;

  @ApiProperty({
    description: 'Deprecated: the SRS level changed (SRS sessions only)',
  })
  rescheduled: boolean;

  @ApiProperty({
    enum: CardState,
    enumName: 'CardState',
    description: 'Deprecated: LEARNING at level 0, REVIEW above',
  })
  state: CardState;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Deprecated: nextReviewAt, or year 9999 when never due',
  })
  due: Date;

  @ApiProperty({ description: 'Deprecated: days of the SRS level' })
  scheduledDays: number;

  @ApiProperty({
    type: CardDto,
    description: 'The whole card, to show every side of it after answering',
  })
  card: CardDto;
}

export class DeckSummaryDto {
  @ApiProperty({ format: 'uuid' })
  deckId: string;

  @ApiProperty()
  title: string;

  @ApiProperty()
  dueCount: number;

  @ApiProperty({ description: 'Cards in the deck never studied' })
  newCount: number;
}

export class StudySummaryDto {
  @ApiProperty({
    type: [DeckSummaryDto],
    description: 'My decks and decks I study, most due first',
  })
  decks: DeckSummaryDto[];

  @ApiProperty()
  totalDue: number;

  @ApiProperty()
  newRemainingToday: number;
}

export class CorrectAnswerDto {
  @ApiProperty({ description: 'Count the answer as right or wrong' })
  @IsBoolean()
  correct: boolean;
}

export class PracticeCountQueryDto {
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    maxItems: MAX_PRACTICE_DECKS,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === undefined ? undefined : Array.isArray(value) ? value : [value],
  )
  @IsArray()
  @ArrayMaxSize(MAX_PRACTICE_DECKS)
  @IsUUID('all', { each: true })
  deckIds?: string[];

  @ApiPropertyOptional({
    enum: LEARNED_FILTERS,
    enumName: 'LearnedFilter',
    default: 'UNLEARNED',
  })
  @IsOptional()
  @IsIn(LEARNED_FILTERS)
  learned?: LearnedFilter;

  @ApiPropertyOptional({ enum: SessionMode, enumName: 'SessionMode' })
  @IsOptional()
  @IsEnum(SessionMode)
  mode?: SessionMode;
}

export class PracticeCountDto {
  @ApiProperty({ example: 57 })
  total: number;
}

export class MatchMissDto {
  @ApiProperty({ example: 0 })
  streak: number;

  @ApiProperty({ example: 40 })
  sessionCoins: number;
}
