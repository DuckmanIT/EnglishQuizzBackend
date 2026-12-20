import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { WordDto } from '../../cards/dto/card.dto.js';
import { PaginationQueryDto } from '../../common/pagination.js';
import { trim } from '../../common/validation.js';
import { LEVEL5_REVIEW_DAYS, SRS_LEVELS } from '../srs.js';
import {
  DIRECTIONS,
  SRS_TYPES,
  type Direction,
  type SrsType,
} from './study.dto.js';

export class SrsSettingsDto {
  @ApiProperty({
    enum: LEVEL5_REVIEW_DAYS,
    description:
      'Days between reviews at level 5; 0 = learned, never reviewed again',
  })
  @Type(() => Number)
  @IsIn(LEVEL5_REVIEW_DAYS)
  level5ReviewDays: number;
}

export class SrsSettingsResultDto extends SrsSettingsDto {
  @ApiProperty({
    description: 'Level-5 words whose next review was recomputed',
  })
  recomputed: number;
}

export class SrsScopeQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'One readable deck; omitted = my decks and decks I study',
  })
  @IsOptional()
  @IsUUID()
  deckId?: string;
}

export class SrsLevelCountDto {
  @ApiProperty({ minimum: 0, maximum: 5 })
  level: number;

  @ApiProperty()
  count: number;

  @ApiProperty()
  dueCount: number;
}

export class SrsCountsDto {
  @ApiProperty({
    type: [SrsLevelCountDto],
    description: 'Always six: level 0 to 5',
  })
  levels: SrsLevelCountDto[];

  @ApiProperty({ description: 'Words in the SRS' })
  total: number;

  @ApiProperty({ description: 'Words due now (level 0 included)' })
  dueCount: number;

  @ApiProperty()
  level0Count: number;
}

export class SrsWordsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: SRS_LEVELS })
  @IsOptional()
  @Type(() => Number)
  @IsIn(SRS_LEVELS)
  level?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  deckId?: string;

  @ApiPropertyOptional({
    maxLength: 100,
    description: 'Text in the term or the definition, any case',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ description: 'Only the words due now' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' || value === true
      ? true
      : value === 'false' || value === false
        ? false
        : value,
  )
  @IsBoolean()
  dueOnly?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 10 })
  override pageSize: number = 10;
}

export class SrsWordDto extends WordDto {
  @ApiProperty({ minimum: 0, maximum: 5 })
  srsLevel: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'null = learned for good (level 5 without a review cycle)',
  })
  nextReviewAt: Date | null;

  @ApiProperty()
  isDue: boolean;
}

export class SrsWordsDto {
  @ApiProperty({
    type: [SrsWordDto],
    description: 'Due soonest first; learned for good last',
  })
  items: SrsWordDto[];

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty()
  total: number;
}

export class SetSrsLevelDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  cardId: string;

  @ApiProperty({ minimum: 0, maximum: 5 })
  @IsInt()
  @Min(0)
  @Max(5)
  level: number;
}

export class SrsProgressDto {
  @ApiProperty({ format: 'uuid' })
  cardId: string;

  @ApiProperty({ minimum: 0, maximum: 5 })
  srsLevel: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  nextReviewAt: Date | null;

  @ApiProperty()
  isDue: boolean;
}

export class CreateSrsSessionDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  deckId?: string;

  @ApiPropertyOptional({
    enum: SRS_LEVELS,
    description: 'Only words at this level',
  })
  @IsOptional()
  @IsIn(SRS_LEVELS)
  level?: number;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: SRS_TYPES,
    enumName: 'SrsType',
    isArray: true,
    minItems: 5,
    maxItems: 5,
    description:
      'Question type of each step 0→1, 1→2, 2→3, 3→4, 4→5. Default QUIZ, QUIZ, TYPE, LISTEN, LISTEN',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(5)
  @ArrayMaxSize(5)
  @IsIn(SRS_TYPES, { each: true })
  stepTypes?: SrsType[];

  @ApiPropertyOptional({
    enum: DIRECTIONS,
    enumName: 'Direction',
    default: 'VI_EN',
  })
  @IsOptional()
  @IsIn(DIRECTIONS)
  direction?: Direction;
}
