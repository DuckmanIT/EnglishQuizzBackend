import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  FIELD_MAX_LENGTH as MAX,
  type ImportDelimiter,
} from '../card-import.js';
import { PaginationQueryDto } from '../../common/pagination.js';
import { trim } from '../../common/validation.js';
import { CardState } from '../../generated/prisma/enums.js';

export class CardInputDto {
  @ApiProperty({ maxLength: MAX.term, example: 'apple' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.term)
  term: string;

  @ApiProperty({ maxLength: MAX.definition, example: 'quả táo' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX.definition)
  definition: string;

  @ApiPropertyOptional({ maxLength: MAX.phonetic, example: '/ˈæp.əl/' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX.phonetic)
  phonetic?: string;

  @ApiPropertyOptional({ maxLength: MAX.partOfSpeech, example: 'noun' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX.partOfSpeech)
  partOfSpeech?: string;

  @ApiPropertyOptional({
    maxLength: MAX.context,
    description:
      'A Vietnamese sentence with the English term in it, shown on the front of the card',
    example:
      'Bức tượng rất dễ vỡ. Khi handle nó, bạn phải dùng cả hai tay và thật nhẹ nhàng.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX.context)
  context?: string;

  @ApiPropertyOptional({ maxLength: MAX.example })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX.example)
  example?: string;

  @ApiPropertyOptional({ maxLength: MAX.exampleTrans })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX.exampleTrans)
  exampleTrans?: string;

  @ApiPropertyOptional({
    maxLength: MAX.note,
    description: 'Free-text note, visible to everyone who can read the deck',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(MAX.note)
  note?: string;

  @ApiPropertyOptional({ format: 'uri' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  imageUrl?: string;

  @ApiPropertyOptional({ format: 'uri' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  audioUrl?: string;
}

export class CreateCardsDto {
  @ApiProperty({ type: [CardInputDto], minItems: 1, maxItems: 500 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CardInputDto)
  cards: CardInputDto[];
}

export class UpdateCardDto extends PartialType(CardInputDto) {}

const DELIMITERS: ImportDelimiter[] = [
  'auto',
  'tab',
  'comma',
  'semicolon',
  'dash',
];

export class ImportCardsDto {
  @ApiProperty({
    description:
      'File content (CSV/TSV) or pasted text. Columns without a header: term, definition, ' +
      'phonetic, partOfSpeech, example, exampleTrans, note, context.',
    maxLength: 1_000_000,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(1_000_000)
  content: string;

  @ApiPropertyOptional({ enum: DELIMITERS, default: 'auto' })
  @IsOptional()
  @IsIn(DELIMITERS)
  delimiter?: ImportDelimiter;

  @ApiPropertyOptional({
    default: false,
    description:
      'First row holds column names (term/word/từ, definition/meaning/nghĩa, …)',
  })
  @IsOptional()
  @IsBoolean()
  hasHeader?: boolean;

  @ApiPropertyOptional({
    default: false,
    description: 'Only parse and return the preview; nothing is saved',
  })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export class CardDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  deckId: string;

  @ApiProperty()
  term: string;

  @ApiProperty()
  definition: string;

  @ApiProperty({ type: String, nullable: true })
  phonetic: string | null;

  @ApiProperty({ type: String, nullable: true })
  partOfSpeech: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'A Vietnamese sentence with the English term in it, shown on the front of the card',
  })
  context: string | null;

  @ApiProperty({ type: String, nullable: true })
  example: string | null;

  @ApiProperty({ type: String, nullable: true })
  exampleTrans: string | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, nullable: true })
  imageUrl: string | null;

  @ApiProperty({ type: String, nullable: true })
  audioUrl: string | null;

  @ApiProperty()
  position: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;
}

export class CardProgressDto {
  @ApiProperty({ enum: CardState, enumName: 'CardState' })
  state: CardState;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Next review',
  })
  due: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastReview: Date | null;

  @ApiProperty({ description: 'Times reviewed' })
  reps: number;

  @ApiProperty({ description: 'Times answered wrong in an SRS review' })
  lapses: number;

  @ApiProperty({ minimum: 0, maximum: 5, description: 'SRS level' })
  srsLevel: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Next SRS review; null = learned for good',
  })
  nextReviewAt: Date | null;
}

export class CardListItemDto extends CardDto {
  @ApiProperty({
    type: CardProgressDto,
    nullable: true,
    description:
      "The caller's study progress on this card; null if never studied",
  })
  progress: CardProgressDto | null;

  @ApiProperty({ description: 'Marked as learned ("Đã thuộc") by the caller' })
  isLearned: boolean;
}

export class CardListDto {
  @ApiProperty({ type: [CardListItemDto] })
  items: CardListItemDto[];

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty()
  total: number;
}

export const WORD_STATUSES = [
  'all',
  'mastered',
  'unmastered',
  'due',
  'new',
] as const;
export type WordStatus = (typeof WORD_STATUSES)[number];

export class ListWordsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Text to find in the term or the definition, any case',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    enum: WORD_STATUSES,
    enumName: 'WordStatus',
    default: 'all',
    description:
      'mastered: same as matureCards in /stats/overview; unmastered: all the others, never studied ones included; ' +
      'due: ready for review; new: never studied',
  })
  @IsOptional()
  @IsIn(WORD_STATUSES)
  status: WordStatus = 'all';

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  deckId?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  override pageSize: number = 50;
}

export class WordDto extends CardListItemDto {
  @ApiProperty()
  deckTitle: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The deck's icon (DeckIcon); null = the default book",
  })
  deckIcon: string | null;

  @ApiProperty({ description: 'Whether the caller may edit the card' })
  isOwner: boolean;

  @ApiProperty({
    description:
      'Well known: SRS level 5, same rule as matureCards in /stats/overview',
  })
  isMastered: boolean;
}

export class WordCountsDto {
  @ApiProperty()
  total: number;

  @ApiProperty({
    description: 'At SRS level 5 (matureCards in /stats/overview)',
  })
  mastered: number;

  @ApiProperty({
    description:
      'Marked as learned ("Đã thuộc", the isLearned flag); unlearned = total - learned',
  })
  learned: number;
}

export class WordListDto {
  @ApiProperty({ type: [WordDto] })
  items: WordDto[];

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ description: 'Words matching the filters' })
  total: number;

  @ApiProperty({
    type: WordCountsDto,
    description:
      'Over all the words in scope, or in deckId when given; q and status do not change it',
  })
  counts: WordCountsDto;
}

export class ImportCardDraftDto {
  @ApiProperty({ description: 'Line in the input the card came from' })
  line: number;

  @ApiProperty()
  term: string;

  @ApiProperty()
  definition: string;

  @ApiPropertyOptional()
  phonetic?: string;

  @ApiPropertyOptional()
  partOfSpeech?: string;

  @ApiPropertyOptional()
  context?: string;

  @ApiPropertyOptional()
  example?: string;

  @ApiPropertyOptional()
  exampleTrans?: string;

  @ApiPropertyOptional()
  note?: string;
}

export class ImportRowErrorDto {
  @ApiProperty()
  line: number;

  @ApiProperty({ example: 'Missing definition' })
  reason: string;
}

export class ImportResultDto {
  @ApiProperty({ enum: ['tab', 'comma', 'semicolon', 'dash'] })
  delimiter: string;

  @ApiProperty({ description: 'Cards saved (0 for a dry run)' })
  importedCount: number;

  @ApiProperty({ type: [ImportCardDraftDto], description: 'Parsed cards' })
  cards: ImportCardDraftDto[];

  @ApiProperty({
    type: [ImportRowErrorDto],
    description: 'Rows that were skipped',
  })
  errors: ImportRowErrorDto[];
}

export class LearnedItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  cardId: string;

  @ApiProperty()
  @IsBoolean()
  isLearned: boolean;
}

export class SetLearnedDto {
  @ApiProperty({ type: [LearnedItemDto], minItems: 1, maxItems: 500 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => LearnedItemDto)
  items: LearnedItemDto[];
}

export class BulkDeleteCardsDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: 500,
    description: 'Repeats are ignored',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  cardIds: string[];
}

export class BulkDeleteCardsResultDto {
  @ApiProperty({ description: 'Distinct cards deleted' })
  deleted: number;
}

export class SetLearnedResultDto {
  @ApiProperty({ description: 'Distinct cards sent' })
  updated: number;
}
